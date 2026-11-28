import type { IncomingMessage, ServerResponse } from 'node:http';
import { bus, type BusMessage } from '../core/bus.ts';

let clients = 0;
export function sseClients(): number { return clients; }

/** Server-Sent Events: one stream per open tab. Heartbeats let the UI show a truthful "connected" state. */
export function attachSse(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(`retry: 3000\n\n`);
  clients++;
  let queued = 0;
  const onMsg = (m: BusMessage) => {
    if (queued > 2000) return; // slow client: drop rather than grow memory without bound
    queued++;
    res.write(`event: ${m.channel}\ndata: ${JSON.stringify(m.data)}\n\n`, () => { queued--; });
  };
  bus.on('message', onMsg);
  const hb = setInterval(() => res.write(`event: heartbeat\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`), 15_000);
  req.on('close', () => { clearInterval(hb); bus.off('message', onMsg); clients--; });
}
