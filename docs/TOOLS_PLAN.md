# Tools Tab — Integration Plan

The **Tools** tab is a launcher for small utilities for operators. It requires operator sign-in
(same session as the Operator tab). Each tool is a self-contained module registered in one place;
the cards and routes are generated from that registry.

**Reference implementation:** *GST Filings*. UI in `web/src/tools/gst-filings/index.tsx`; API in
`server/src/tools/gst.js` (with `gst-portal.js` and `captcha-ocr.js`), mounted at `/api/tools/gst`.
It reads app data (clients and their GSTIN), calls an external service, and caches results in its own
table (`gst_filings`). Copy its structure for new tools.

## 1. Frontend: tool registry (in place)

[`web/src/tools/registry.ts`](../web/src/tools/registry.ts) exports a `tools` array:

```ts
{
  id: "client-lookup",            // URL: /tools/client-lookup
  name: "Client Lookup",
  description: "Search a client's details across events",
  icon: Search,                   // any lucide-react icon
  component: ClientLookup,        // rendered on the tool page
  status: "beta",                 // optional badge
}
```

[`ToolsPage.tsx`](../web/src/pages/tools/ToolsPage.tsx) renders a card per tool, and `/tools/:toolId`
renders the tool inside a `<Suspense>` boundary with an "All tools" back link and the operator login gate.

### Adding a tool (frontend)

1. Create `web/src/tools/<tool-id>/index.tsx` using shadcn/ui components (Card, Table, Input…) for consistent styling.
2. Register it lazily so tools don't grow the main bundle:
   ```ts
   import { lazy } from "react"
   import { Search } from "lucide-react"
   const ClientLookup = lazy(() => import("./client-lookup"))

   export const tools: ToolDefinition[] = [
     { id: "client-lookup", name: "Client Lookup", description: "…", icon: Search, component: ClientLookup },
   ]
   ```
3. Call its API with the shared client: `api.get("/tools/client-lookup/search?q=acme")`.

## 2. Backend: tool API modules (scaffold in place)

[`server/src/tools/index.js`](../server/src/tools/index.js) is mounted at `/api/tools` and already
requires an operator session (`req.operator` = `{ id, name, username, email }`).

```
server/src/tools/
  index.js              // mounts every tool router
  client-lookup.js      // export default express.Router()
```

```js
// server/src/tools/index.js
import clientLookup from './client-lookup.js';
tools.use('/client-lookup', clientLookup);

// server/src/tools/client-lookup.js
import { Router } from 'express';
import { db } from '../db.js';
const r = Router();
r.get('/search', (req, res) => {
  res.json(db.prepare(`SELECT client_name, details FROM event_tasks
    WHERE operator_id = ? AND client_name LIKE ?`).all(req.operator.id, `%${req.query.q ?? ''}%`));
});
export default r;
```

Tools that need storage create their own tables (`CREATE TABLE IF NOT EXISTS tool_<id>_…`) at module load.

## 3. Optional: per-tool access & feature flags

When needed, add a `tool_settings (tool_id, enabled)` table plus an `operator_tools (operator_id, tool_id)`
table, an admin screen to toggle them, and a `GET /api/tools` endpoint that returns the enabled ids. The
Tools page then filters `registry.ts` by that list, and each tool router checks access in a small middleware.

## 4. Checklist per new tool

- [ ] UI in `web/src/tools/<id>/`, registered in `registry.ts`
- [ ] API (if any) in `server/src/tools/<id>.js`, mounted in `server/src/tools/index.js`
- [ ] `npm run build` in `web`, restart the service
