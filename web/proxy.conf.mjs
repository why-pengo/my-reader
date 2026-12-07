// /api goes to FastAPI: the api container in compose, a local uvicorn in e2e.
export default {
  '/api': { target: process.env.API_URL ?? 'http://localhost:13021', changeOrigin: true },
};
