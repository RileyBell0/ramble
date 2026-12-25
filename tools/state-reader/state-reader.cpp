// state-reader: read a text with a language model and write out the model's internal state at the last K tokens, or
// averaged over every span of S tokens, for chosen layers. Nothing is generated.
//
// Jobs come on stdin, one a line, three fields separated by tabs, and an optional fourth:
//     <file holding the text>   <file holding text to add after it, or ->   <file to write>   [fresh]
// Environment: STATE_LAYERS (comma list of layer numbers, 0-based; the program's default "7,15,23,31"; the service,
// serve.py, sets its own), STATE_TAIL (K; default 400), STATE_SPAN (S; default 0, off: see below; the service sets 64).
// Output file: "HST1", then int32 n_targets, K, n_embd, n_body_tokens, n_suffix_tokens; then for each target an int32
// layer number (-1 = the final normalised output) followed by K * n_embd float32, row k being token N - K + k.
// Modelled on tools/cvector-generator (the evaluation callback and the "l_out" tensors).
//
// A read that builds on the one before (span mode only). Consecutive texts mostly share their start (the
// thinker's context grows at its end between rebuilds of its view), so a read keeps what the read before it decoded
// and decodes only from a point R where the two texts' tokens still agree, giving what a fresh read of the whole text
// gives. Three things make that hold, not merely come close:
//   - R is a multiple of the batch size (-b = -ub, 512 from the service), so every batch from R on holds the same
//     tokens at the same positions as in a fresh read, and so does every batch before R, decoded by the read before.
//   - R is a multiple of the span S (512 is), so the spans before R are whole and their means, kept from the read
//     before, are the fresh read's; the spans from R on are worked out anew.
//   - The model is a hybrid (attention layers and recurrent layers): the attention cache can be cut back to R
//     (llama_memory_seq_rm), but a recurrent state exists only for the last token decoded, so it is taken as it stood
//     at R from a checkpoint (llama_state_seq_get_data_ext, partial: the recurrent part only), copied to the host as a
//     read passes chosen batch ends. The attention cache before R (q8_0) holds the very bits a fresh read wrote there.
// Checkpoints are taken at the batch ends 0, 1, 2, 4, 8, ... batches back from a read's last whole batch; those of
// earlier reads at or before R stay good and are carried; then one is kept for each stretch of distance back (0, 1,
// 2-3, 4-7, 8-15, ... batches), the latest in it. So a new text that parts from the last one near its end (the usual
// case) resumes close to it, and one that parts far back still resumes near there, even after a chain of reads each
// of which decoded only its own end: with the exact distances alone kept, such a chain would leave no checkpoint far
// back, and a text parting there would be read fresh. "fresh" on a job (or a text that agrees on fewer than 512 tokens)
// clears the memory and reads from the start. The answer's "kept" is R, the tokens not decoded again.
#include "ggml.h"
#include "ggml-backend.h"
#include "arg.h"
#include "common.h"
#include "llama.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <iterator>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct cb_state {
    bool want = false;                         // capture during this batch?
    int  n_rows = 0;                           // rows expected (the batch's token count)
    std::map<int, bool> layers;                // layer numbers wanted (-1 = result_norm)
    std::map<int, std::vector<float>> got;     // layer -> n_rows * n_embd
};

static int target_of(const char * name) {
    if (strcmp(name, "result_norm") == 0) return -1;
    if (strncmp(name, "l_out-", 6) == 0) return atoi(name + 6);
    return -2;
}

static bool cb_eval(struct ggml_tensor * t, bool ask, void * user_data) {
    auto * s = (cb_state *) user_data;
    if (!s->want) return false;
    int target = target_of(t->name);
    if (target == -2 || !s->layers.count(target)) return false;
    if (ask) return true;
    if (t->type != GGML_TYPE_F32 || t->ne[1] != s->n_rows) return true;
    std::vector<float> buf((size_t) t->ne[0] * (size_t) t->ne[1]);
    ggml_backend_tensor_get(t, buf.data(), 0, ggml_nbytes(t));
    s->got[target] = std::move(buf);
    return true;
}

static std::string slurp(const std::string & path) {
    std::ifstream f(path, std::ios::binary);
    std::stringstream ss; ss << f.rdbuf(); return ss.str();
}

// What the last span read left behind for the next: its tokens, its span means a layer, and the
// recurrent state at some of its batch ends. `good` is false when the model's memory does not hold that read whole.
struct last_read {
    bool good = false;
    std::vector<llama_token> toks;
    std::map<int, std::vector<float>> spans;           // layer -> n_spans * n_embd
    std::map<int, std::vector<uint8_t>> checkpoints;   // batch end (tokens before it) -> recurrent state there
    void forget() { good = false; toks.clear(); spans.clear(); checkpoints.clear(); }
};

// Whether a batch end `at` is one to take a checkpoint at in a read of N tokens: 0, 1, 2, 4, 8, ... batches back from
// its last whole batch's end.
static bool kept_end(int at, int N, int n_batch) {
    const int back = (N / n_batch * n_batch - at) / n_batch;
    return back >= 0 && (back & (back - 1)) == 0;
}

// The checkpoints worth keeping after a read of N tokens: for each stretch of distance back from its last whole
// batch's end (0, 1, 2-3, 4-7, ... batches), the latest one in it.
static void thin(std::map<int, std::vector<uint8_t>> & checkpoints, int N, int n_batch) {
    std::map<int, int> latest;  // stretch -> batch end
    for (auto & kv : checkpoints) {
        int back = (N / n_batch * n_batch - kv.first) / n_batch, stretch = 0;
        while (back > 0) { stretch++; back >>= 1; }
        latest[stretch] = std::max(latest[stretch], kv.first);
    }
    for (auto it = checkpoints.begin(); it != checkpoints.end(); ) {
        int back = (N / n_batch * n_batch - it->first) / n_batch, stretch = 0;
        while (back > 0) { stretch++; back >>= 1; }
        it = latest[stretch] == it->first ? std::next(it) : checkpoints.erase(it);
    }
}

int main(int argc, char ** argv) {
    common_params params;
    common_init();
    if (!common_params_parse(argc, argv, params, LLAMA_EXAMPLE_COMMON)) return 1;

    cb_state st;
    std::string layers = getenv("STATE_LAYERS") ? getenv("STATE_LAYERS") : "7,15,23,31";
    { std::stringstream ss(layers); std::string item; while (std::getline(ss, item, ',')) st.layers[atoi(item.c_str())] = true; }
    st.layers[-1] = true;
    const int K_max = getenv("STATE_TAIL") ? atoi(getenv("STATE_TAIL")) : 400;
    // STATE_SPAN: instead of the last K tokens, EVERY token is read with capture on, a batch at a
    // time, and each layer is written as its mean over each span of S tokens along the whole text (the last span may be
    // short). So a state can be taken afterwards over any stretch of a long reading. Pass -b and -ub the same (512).
    // The final output (result_norm) is not written in this mode: only one token a batch is asked for an output, so
    // that the model's whole vocabulary is not worked out for every token.
    const int S_span = getenv("STATE_SPAN") ? atoi(getenv("STATE_SPAN")) : 0;
    if (S_span > 0) st.layers.erase(-1);

    params.cb_eval = cb_eval;
    params.cb_eval_user_data = &st;
    params.warmup = false;

    llama_backend_init();
    auto llama_init = common_init_from_params(params);
    auto * model = llama_init->model();
    auto * ctx   = llama_init->context();
    if (!model || !ctx) { fprintf(stderr, "state-reader: could not load the model\n"); return 1; }
    const int n_embd  = llama_model_n_embd(model);
    const int n_batch = (int) llama_n_batch(ctx);
    fprintf(stderr, "state-reader: ready, n_embd %d, n_layer %d, n_batch %d, tail %d\n", n_embd, llama_model_n_layer(model), n_batch, K_max);
    printf("READY\n"); fflush(stdout);

    last_read last;
    auto * mem = llama_get_memory(ctx);
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        std::stringstream ls(line); std::string body_path, suffix_path, out_path, mode;
        std::getline(ls, body_path, '\t'); std::getline(ls, suffix_path, '\t'); std::getline(ls, out_path, '\t');
        std::getline(ls, mode, '\t');
        std::vector<llama_token> toks = common_tokenize(ctx, slurp(body_path), true, false);
        const int n_body = (int) toks.size(); int n_suffix = 0;
        if (suffix_path != "-" && !suffix_path.empty()) {
            std::vector<llama_token> more = common_tokenize(ctx, slurp(suffix_path), false, false);
            n_suffix = (int) more.size(); toks.insert(toks.end(), more.begin(), more.end());
        }
        const int N = (int) toks.size();
        const int K = std::min(K_max, std::min(N, n_batch));
        if (N < 2 || N > (int) llama_n_ctx(ctx)) { printf("FAIL\t%s\ttokens %d\n", out_path.c_str(), N); fflush(stdout); continue; }

        st.want = false; st.got.clear();
        if (S_span > 0) {
            // where to begin (see the head of this file): the latest kept batch end at or before the last
            // token the two texts agree on; 0, a fresh read
            int R = 0;
            if (last.good && mode != "fresh" && n_batch % S_span == 0) {
                int agree = 0;
                const int most = (int) std::min(last.toks.size(), toks.size());
                while (agree < most && last.toks[agree] == toks[agree]) agree++;
                for (auto & kv : last.checkpoints) if (kv.first <= agree && kv.first <= N) R = kv.first;
            }
            if (R > 0) {
                const auto & saved = last.checkpoints[R];
                const bool back = llama_state_seq_set_data_ext(ctx, saved.data(), saved.size(), 0, LLAMA_STATE_SEQ_FLAGS_PARTIAL_ONLY) == saved.size()
                    && llama_memory_seq_rm(mem, 0, R, -1);
                if (!back) { fprintf(stderr, "state-reader: could not go back to token %d; reading afresh\n", R); R = 0; }
            }
            std::map<int, std::vector<float>> sums, outv; int in_span = 0, n_spans = 0; bool good = true;
            std::map<int, std::vector<uint8_t>> checkpoints;
            if (R > 0) {
                for (auto & kv : last.spans) outv[kv.first].assign(kv.second.begin(), kv.second.begin() + (size_t) (R / S_span) * n_embd);
                n_spans = R / S_span;
                for (auto & kv : last.checkpoints) if (kv.first <= R) checkpoints[kv.first] = std::move(kv.second);
            } else {
                llama_memory_clear(mem, true);
            }
            last.forget();  // the memory no longer holds the last read whole, whatever happens next
            for (int off = R; off < N && good; off += n_batch) {
                const int n = std::min(n_batch, N - off);
                common_batch batch(ctx);
                // a token's position is its place in the text (as the memory's next position was, in a fresh read)
                for (int i = 0; i < n; i++) batch.add(toks[off + i], off + i, 0, i == n - 1);
                st.got.clear(); st.want = true; st.n_rows = n;
                good = llama_process(ctx, LLAMA_PROCESS_TYPE_DECODE, batch.get()) == 0;
                st.want = false;
                if (!good || st.got.size() != st.layers.size()) { good = false; break; }
                const int end = off + n;
                if (end % n_batch == 0 && kept_end(end, N, n_batch)) {
                    auto & cp = checkpoints[end];
                    cp.resize(llama_state_seq_get_size_ext(ctx, 0, LLAMA_STATE_SEQ_FLAGS_PARTIAL_ONLY));
                    cp.resize(llama_state_seq_get_data_ext(ctx, cp.data(), cp.size(), 0, LLAMA_STATE_SEQ_FLAGS_PARTIAL_ONLY));
                    if (cp.empty()) checkpoints.erase(end);
                }
                for (int r = 0; r < n; r++) {
                    for (auto & kv : st.got) {
                        auto & sm = sums[kv.first]; if (sm.empty()) sm.assign(n_embd, 0.f);
                        const float * row = kv.second.data() + (size_t) r * n_embd;
                        for (int d = 0; d < n_embd; d++) sm[d] += row[d];
                    }
                    in_span++;
                    if (in_span == S_span || off + r + 1 == N) {
                        for (auto & kv : sums) { auto & o = outv[kv.first]; for (int d = 0; d < n_embd; d++) o.push_back(kv.second[d] / in_span); std::fill(kv.second.begin(), kv.second.end(), 0.f); }
                        in_span = 0; n_spans++;
                    }
                }
            }
            if (!good) { printf("FAIL\t%s\tspans, got %zu of %zu\n", out_path.c_str(), st.got.size(), st.layers.size()); fflush(stdout); continue; }
            FILE * fs = fopen(out_path.c_str(), "wb");
            if (!fs) { printf("FAIL\t%s\tcannot write\n", out_path.c_str()); fflush(stdout); continue; }
            int32_t hs[5] = { (int32_t) outv.size(), n_spans, n_embd, N, S_span };
            fwrite("HSP1", 1, 4, fs); fwrite(hs, sizeof(int32_t), 5, fs);
            for (auto & kv : outv) { int32_t id = kv.first; fwrite(&id, sizeof(int32_t), 1, fs); fwrite(kv.second.data(), sizeof(float), kv.second.size(), fs); }
            fclose(fs);
            thin(checkpoints, N, n_batch);
            size_t held = 0; for (auto & kv : checkpoints) held += kv.second.size();
            fprintf(stderr, "state-reader: %d tokens, %d kept, %d decoded; %zu checkpoints held, %.1f MiB\n", N, R, N - R, checkpoints.size(), held / 1048576.0);
            last.good = true; last.toks = toks; last.spans = std::move(outv); last.checkpoints = std::move(checkpoints);
            printf("OK\t%s\ttokens %d\tspans %d\tspan %d\tkept %d\n", out_path.c_str(), N, n_spans, S_span, R); fflush(stdout);
            continue;
        }
        llama_memory_clear(mem, true);
        last.forget();
        bool ok = true;
        for (int off = 0; off < N - K && ok; off += n_batch) {
            const int n = std::min(n_batch, N - K - off);
            common_batch batch = common_batch_get_one(ctx, toks.data() + off, n);
            ok = llama_process(ctx, LLAMA_PROCESS_TYPE_DECODE, batch.get()) == 0;
        }
        if (ok) {
            common_batch batch(ctx);
            llama_pos pos = llama_memory_seq_pos_max(llama_get_memory(ctx), 0) + 1;
            for (int i = N - K; i < N; i++) batch.add(toks[i], pos++, 0, true);
            st.want = true; st.n_rows = K;
            ok = llama_process(ctx, LLAMA_PROCESS_TYPE_DECODE, batch.get()) == 0;
            st.want = false;
        }
        if (!ok || st.got.size() != st.layers.size()) { printf("FAIL\t%s\tgot %zu of %zu\n", out_path.c_str(), st.got.size(), st.layers.size()); fflush(stdout); continue; }

        FILE * f = fopen(out_path.c_str(), "wb");
        if (!f) { printf("FAIL\t%s\tcannot write\n", out_path.c_str()); fflush(stdout); continue; }
        int32_t head[5] = { (int32_t) st.got.size(), K, n_embd, n_body, n_suffix };
        fwrite("HST1", 1, 4, f); fwrite(head, sizeof(int32_t), 5, f);
        for (auto & kv : st.got) { int32_t id = kv.first; fwrite(&id, sizeof(int32_t), 1, f); fwrite(kv.second.data(), sizeof(float), kv.second.size(), f); }
        fclose(f);
        printf("OK\t%s\ttokens %d\tbody %d\tsuffix %d\tK %d\n", out_path.c_str(), N, n_body, n_suffix, K); fflush(stdout);
    }
    llama_backend_free();
    return 0;
}
