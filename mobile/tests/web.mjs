// Lets tests load files that import the web app's shared code as "@web/...", the way metro and tsc do.
import { registerHooks } from "node:module";

registerHooks({ resolve: (name, context, next) => next(name.startsWith("@web/") ? new URL(`../../web/src/lib/${name.slice(5)}`, import.meta.url).href : name, context) });
