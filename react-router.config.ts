import type { Config } from "@react-router/dev/config";

export default {
  ssr: true,
  // Ship the route manifest with the page instead of fetching /__manifest
  // later: the access check answers that path like any other, so off the home
  // network (or before setup) lazy discovery would get a 403.
  routeDiscovery: { mode: "initial" },
  future: {
    v8_middleware: true,
    v8_passThroughRequests: true,
    v8_splitRouteModules: true,
    v8_trailingSlashAwareDataRequests: true,
    v8_viteEnvironmentApi: true,
  },
} satisfies Config;
