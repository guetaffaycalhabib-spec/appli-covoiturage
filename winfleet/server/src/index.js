import { createApp } from './app.js';
import { demarrerTaches } from './jobs.js';

const port = Number(process.env.PORT) || 3001;
const app = createApp();
demarrerTaches(app.locals.db, app.locals.mailer);
app.listen(port, () => console.log(`WinFleet API sur http://localhost:${port}`));
