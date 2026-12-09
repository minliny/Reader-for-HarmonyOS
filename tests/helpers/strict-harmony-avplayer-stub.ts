/**
 * Strict HarmonyOS @kit.MediaKit AVPlayer simulator enforcing async state machine:
 *   idle -> (dataSrc=...) --async--> initialized -> prepare() --async--> prepared -> play() -> playing
 * Calling audioRendererInfo setter or prepare() while state !== 'initialized' throws 5400102.
 */
export const STRICT_HARMONY_AVPLAYER_STUB = `
  function stateError(op, current) {
    const err = new Error('Operation not allowed in current state: ' + op + ' while ' + current);
    err.code = 5400102;
    return err;
  }

  class StrictAVPlayer {
    constructor() {
      this._state = 'idle';
      this._listeners = new Map();
      this._dataSrc = undefined;
      this._audioRendererInfo = undefined;
      this._released = false;
      this._timers = new Set();
    }
    get state() { return this._state; }
    get dataSrc() { return this._dataSrc; }
    set dataSrc(value) {
      if (this._state !== 'idle') throw stateError('set dataSrc', this._state);
      this._dataSrc = value;
      const t = setTimeout(() => {
        this._timers.delete(t);
        if (this._released || this._state !== 'idle') return;
        this._transition('initialized');
      }, 0);
      this._timers.add(t);
    }
    get audioRendererInfo() { return this._audioRendererInfo; }
    set audioRendererInfo(value) {
      if (this._state !== 'initialized') {
        throw stateError('set audioRendererInfo', this._state);
      }
      this._audioRendererInfo = value;
    }
    on(event, cb) {
      if (!this._listeners.has(event)) this._listeners.set(event, new Set());
      this._listeners.get(event).add(cb);
    }
    off(event, cb) {
      if (cb === undefined) this._listeners.delete(event);
      else this._listeners.get(event)?.delete(cb);
    }
    _emit(event, ...args) {
      for (const cb of Array.from(this._listeners.get(event) ?? [])) {
        cb(...args);
      }
    }
    _transition(next) {
      this._state = next;
      this._emit('stateChange', next, 0);
    }
    async prepare() {
      if (this._state !== 'initialized') throw stateError('prepare', this._state);
      this._transition('prepared');
    }
    async play() {
      if (this._state !== 'prepared' && this._state !== 'paused' && this._state !== 'completed') {
        throw stateError('play', this._state);
      }
      this._transition('playing');
      if (typeof globalThis.__strictAvPlayerAutoCompleteMs === 'number') {
        const t = setTimeout(() => {
          this._timers.delete(t);
          if (!this._released && this._state === 'playing') this._transition('completed');
        }, globalThis.__strictAvPlayerAutoCompleteMs);
        this._timers.add(t);
      }
    }
    async pause() {
      if (this._state === 'playing') this._transition('paused');
    }
    async stop() {
      if (this._state === 'prepared' || this._state === 'playing' || this._state === 'paused' || this._state === 'completed') {
        this._transition('stopped');
      }
    }
    async reset() {
      for (const t of this._timers) clearTimeout(t);
      this._timers.clear();
      this._dataSrc = undefined;
      this._transition('idle');
    }
    async release() {
      this._released = true;
      for (const t of this._timers) clearTimeout(t);
      this._timers.clear();
      this._state = 'released';
      this._emit('stateChange', 'released', 0);
      this._listeners.clear();
    }
  }

  export const media = {
    async createAVPlayer() {
      const player = new StrictAVPlayer();
      globalThis.__strictAvPlayers?.push(player);
      return player;
    },
  };
`;

export function resetStrictHarmonyAvPlayers(): void {
  const globals = globalThis as Record<string, unknown>;
  const players = globals['__strictAvPlayers'];
  if (Array.isArray(players)) {
    players.length = 0;
  }
  delete globals['__strictAvPlayerAutoCompleteMs'];
}
