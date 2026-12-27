import { JOBS, type Job } from './Baker';

const buffers = (o: unknown, out: Transferable[] = []): Transferable[] => { if (ArrayBuffer.isView(o)) out.push(o.buffer as ArrayBuffer); else if (Array.isArray(o)) { if (ArrayBuffer.isView(o[0])) o.forEach((v) => buffers(v, out)); } else if (o && typeof o === 'object') for (const v of Object.values(o)) buffers(v, out); return out; };
self.onmessage = (e: MessageEvent<{ id: number; job: Job; args: number[] }>) => {
  const { id, job, args } = e.data, r = (JOBS[job] as (...a: number[]) => unknown)(...args); (self as unknown as Worker).postMessage({ id, r }, buffers(r));
};
