// The route table: method + path → handler, first match wins.
//
// A route is { method, name, handler } plus one way of matching the URL:
//   path         — the URL is exactly this
//   path, query  — exactly this, or this followed by "?…"
//   prefix       — the URL starts with this
//   test(url, req) — anything else (the dashapp's page fallback looks at Accept)
//
// URLs are matched raw, query string included, exactly as the old if-chain did:
// "/api/jobs?x" is not "/api/jobs" unless the route says `query: true`.

export function routeMatches(route, method, url, req) {
  if (route.method !== method) return false;
  if (route.test) return Boolean(route.test(url, req));
  if (route.prefix !== undefined) return url.startsWith(route.prefix);
  if (url === route.path) return true;
  return Boolean(route.query) && url.startsWith(`${route.path}?`);
}

export function createRouter(routes) {
  return {
    routes,
    resolve(method, url, req) {
      return routes.find((route) => routeMatches(route, method, url, req)) || null;
    },
  };
}

/**
 * The server's request listener: authorization first, before any route is
 * looked at, then the matching handler or a bare 404.
 */
export function createRequestHandler({ isAuthorized, router }) {
  return async (req, res) => {
    if (!isAuthorized(req)) {
      console.warn(`🚫 Rejected ${req.method} ${req.url} from ${req.socket.remoteAddress}`);
      res.writeHead(401, { "Content-Type": "text/plain" }).end("Unauthorized");
      return;
    }
    const url = req.url || "/";
    const route = router.resolve(req.method, url, req);
    if (!route) {
      res.writeHead(404).end();
      return;
    }
    await route.handler(req, res, url);
  };
}
