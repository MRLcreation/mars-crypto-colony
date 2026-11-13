// Entry point used by `npm start` (Railway). The real server lives in server/index.mjs.
import { createApp } from './server/index.mjs';
const PORT = process.env.PORT || 8080;
createApp().then(app => app.listen(PORT, () => console.log('Mars Crypto Colony on :' + PORT))).catch(e => { console.error('startup failed', e); process.exit(1); });
