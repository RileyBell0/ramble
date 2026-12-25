/** Docker, as the harness runs it: one command and its output, and why no container can be started. */

/**
 * The image each container is made from (`oven/bun:1.4.5-slim` with bash, git, ripgrep, python3, sudo and tzdata), built
 * beforehand and never pulled, or the one `HARNESS_SANDBOX_IMAGE` names.
 */
export const IMAGE = process.env["HARNESS_SANDBOX_IMAGE"] || "harness-thinker-sandbox:bun-1.4.5";

/** A Docker command's output; rejects with what it said where it failed. */
export async function docker(args: readonly string[]): Promise<string> {
  const ran = Bun.spawn(["docker", ...args], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const [out, err, code] = await Promise.all([
    new Response(ran.stdout).text(),
    new Response(ran.stderr).text(),
    ran.exited,
  ]);
  if (code !== 0) {
    throw new Error(err.trim() || `docker ${args[0]} exited ${code}`);
  }
  return out;
}

/**
 * Why no container can be started, or null where one can: no `docker` command, no daemon answering, or the image not
 * built. Asked as a run starts, before anything of it is made.
 */
export async function dockerFault(): Promise<string | null> {
  const whose = "the harness's tools run in a Docker container";
  try {
    await docker(["image", "inspect", "--format", "{{.Id}}", IMAGE]);
    return null;
  } catch (error) {
    if (noDockerCommand(error)) {
      return `${whose}, and Docker is needed: no docker command was found`;
    }
    return /no such image/i.test(said(error))
      ? `${whose}, and its image ${IMAGE} is not here: build it (docker build -t ${IMAGE} docker/thinker-sandbox)`
      : `${whose}, and Docker is needed: ${said(error)}`;
  }
}

/** Whether a command failed because this machine has no `docker` command. */
export const noDockerCommand = (error: unknown): boolean => (error as { code?: unknown }).code === "ENOENT"; // cast: a spawn's error, read for its code

export const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));
