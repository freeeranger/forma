/**
 * A connection to a server that can be cut and mended, as a phone's is in a lift: a small proxy in front of it.
 * (The browser's own offline mode leaves open streams and sockets alone.)
 */
import http from "node:http";
import net, { type AddressInfo, type Socket } from "node:net";

export type Link = { url: string; cut(): void; mend(): void; close(): Promise<void> };

export async function linkTo(target: string): Promise<Link> {
  const to = new URL(target);
  const open = new Set<Socket>();
  let up = true;
  const headers = (h: http.IncomingHttpHeaders) => ({ ...h, host: to.host });
  const server = http.createServer((req, res) => {
    const on = http.request({ host: to.hostname, port: to.port, path: req.url, method: req.method, headers: headers(req.headers) }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    on.on("error", () => res.destroy());
    res.on("close", () => on.destroy());
    req.pipe(on);
  });
  server.on("upgrade", (req, socket, head) => {
    const on = net.connect(Number(to.port), to.hostname, () => {
      const lines = Object.entries(headers(req.headers)).map(([k, v]) => `${k}: ${v}`);
      on.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`);
      on.write(head);
      on.pipe(socket).pipe(on);
    });
    const end = () => {
      on.destroy();
      socket.destroy();
    };
    for (const s of [on, socket]) s.on("error", end).on("close", end);
  });
  server.on("connection", (s) => {
    if (!up) return void s.destroy();
    open.add(s);
    s.on("close", () => open.delete(s));
  });
  await new Promise<void>((r) => server.listen(0, "localhost", r));
  const cut = () => {
    up = false;
    for (const s of open) s.destroy();
  };
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}${to.pathname}`,
    cut,
    mend: () => {
      up = true;
    },
    close: () => {
      cut();
      return new Promise((r) => server.close(() => r()));
    },
  };
}
