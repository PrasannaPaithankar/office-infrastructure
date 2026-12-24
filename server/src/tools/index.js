import { Router } from 'express';
import { requireOperator } from '../auth.js';
import gst from './gst.js';

/**
 * Server side of the Tools tab. Mount each tool's router here, e.g.
 *   import clientLookup from './client-lookup.js';
 *   tools.use('/client-lookup', clientLookup);
 * See docs/TOOLS_PLAN.md.
 */
const tools = Router();
tools.use(requireOperator);
tools.use('/gst', gst);

export default tools;
