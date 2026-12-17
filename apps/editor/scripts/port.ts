import { connect } from "node:net";

function answers(address: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: address, port, timeout: 1000 });
    const done = (taken: boolean) => {
      socket.destroy();
      resolve(taken);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("timeout", () => done(false));
  });
}

/**
 * Where another server answers on port, or null. Both loopback addresses count: on 127.0.0.1 alone,
 * Next does not see a server another project runs on ::1, and localhost would open that one.
 */
export async function portHolder(port: number): Promise<string | null> {
  const [v4, v6] = await Promise.all([answers("127.0.0.1", port), answers("::1", port)]);
  return v4 ? `127.0.0.1:${port}` : v6 ? `[::1]:${port}` : null;
}

/** Why Laken does not start on port. Agents are set up for the port Laken starts on by default. */
export function portTaken(port: number, holder: string, chosen: boolean): string {
  const then = chosen ? " Stop it, or pick a free port with -p." : " Agents reach Laken on this port, so free it, or pick another with -p and point them there.";
  return `Port ${port} is in use: another server answers at ${holder}, and localhost:${port} would open it.${then}`;
}
