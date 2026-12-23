import { Router } from 'express';
import { requireOperator } from '../auth.js';

/**
 * Server side of the Tools tab. Mount each tool's router here, e.g.
 *   import clientLookup from './client-lookup.js';
 *   tools.use('/client-lookup', clientLookup);
 * See docs/TOOLS_PLAN.md.
 */
const tools = Router();
tools.use(requireOperator);

export default tools;
