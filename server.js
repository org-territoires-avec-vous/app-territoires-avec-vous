// Écoute seulement. Toute route se monte dans app.js.
import { construireApp } from './app.js';

const port = Number(process.env.PORT) || 3000;
construireApp().listen(port, () => {
  console.log(`Territoires Avec Vous à l’écoute sur le port ${port}`);
});
