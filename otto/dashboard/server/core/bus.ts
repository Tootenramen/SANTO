import { EventEmitter } from 'node:events';

export interface BusMessage {
  channel: 'event' | 'source' | 'lock' | 'notification' | 'app' | 'git' | 'journal' | 'board' | 'decision' | 'action' | 'system' | 'ingest' | 'otto';
  data: unknown;
}

class Bus extends EventEmitter {
  publish(channel: BusMessage['channel'], data: unknown): void {
    this.emit('message', { channel, data } satisfies BusMessage);
  }
}

export const bus = new Bus();
bus.setMaxListeners(200);
