# VulGent Next.js frontend

In this directory, run `npm install` and `npm run dev`. Open http://localhost:3000.

Run the existing VulGent API separately. The frontend uses http://127.0.0.1:8000 by default. Set `VULGENT_API_URL` in `.env.local` if the current VulGent API uses a different port or origin, then restart Next.js.

`npm run build` produces a production build. Use `npm start` to serve it. The frontend forwards a limited set of existing API routes and the session cookie. It needs no database credentials or migrations.

Chat history is stored in the current browser under this frontend's origin and account scope. History saved under a different port remains at that origin.

Open `/ctf` to submit flags earned in the workspace. See [Flag submission](SECURITY-AUDIT.md#flag-submission) for organizer setup.
