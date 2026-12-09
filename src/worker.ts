import { type CFEnv, onRequest } from "../functions/api/[[route]]";

interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?: () => void;
}

export default {
  async fetch(
    request: Request,
    env: CFEnv,
    ctx: WorkerExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return onRequest({
        request,
        env,
        waitUntil: (promise) => ctx.waitUntil(promise),
      });
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not found", { status: 404 });
  },
};
