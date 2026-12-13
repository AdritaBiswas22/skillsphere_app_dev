import { parseProxyTarget } from "@/lib/api-proxy/config";
import { forwardToBackend } from "@/lib/api-proxy/forward";

/** Seconds a hosted function may run; longer than the backend timeout. */
export const maxDuration = 60;

/**
 * The backend under the dashboard's own address, for hosting on two sites.
 * Switched off (404) unless API_PROXY_TARGET is set.
 */
async function handle(request: Request): Promise<Response> {
  return forwardToBackend(request, {
    target: parseProxyTarget(process.env.API_PROXY_TARGET),
  });
}

export { handle as GET, handle as POST };
