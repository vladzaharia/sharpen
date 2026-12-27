// A made-up LiveBarn on this machine: the API that starts a sign-in, its login pages and
// the web app, told apart by the host the browser asked for. Runs one case and prints
// what the sign-in gave back and which requests arrived.
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { chromium } from "playwright-core";
import { signIn } from "../livebarn/signin.mjs";

const { name, key, cert } = JSON.parse(readFileSync(0, "utf8"));
const API = "prod-watch-oktaapi.livebarn.com";
const LOGIN = "auth.watch.livebarn.com";
const APP = "watch.livebarn.com";
const EMAIL = "Player@example.com";
const shown = name === "other_account" ? "someone@example.com" : EMAIL;
const user = `<input name="username" value="${name === "no_account" ? "" : shown}">`;
const captcha =
  '<div id="captcha-container" data-captcha-provider="made-up"></div>';
const page = (body) =>
  `<!doctype html><form method="post">${body}<button type="submit">Show</button></form>`;
const first = page(
  `${user}${name === "challenge_first" ? captcha : ""}<button type="submit">Continue</button>`,
);
const second = page(
  `<input name="username" value="${shown}" readonly>${name === "challenge_second" ? captcha : ""}` +
    '<input type="password" name="password"><button type="submit">Log in</button>',
);
const seen = [];
const back = {
  other_path: `https://${APP}/other?code=made-up-code-1`,
  other_host: `https://${LOGIN}/authorize?code=made-up-code-1`,
  no_code: `https://${APP}/authorize?error=access_denied`,
}[name];

const server = createServer({ key, cert }, async (request, response) => {
  const host = request.headers.host;
  const url = new URL(request.url, `https://${host}`);
  // A full browser asks for this by itself; the headless shell does not.
  if (url.pathname === "/favicon.ico") return response.writeHead(404).end();
  let body = "";
  for await (const chunk of request) body += chunk;
  const form = new URLSearchParams(body);
  seen.push(
    `${request.method} ${host}${url.pathname}${form.has("password") ? " password" : ""}`,
  );
  const send = (status, text = "", headers = {}) =>
    response
      .writeHead(status, { "content-type": "text/html", ...headers })
      .end(text);
  if (host === API && url.pathname === "/oauth2/authorization/auth0") {
    if (request.headers.cookie !== "JSESSIONID=abc123") return send(400);
    if (name === "elsewhere")
      return send(302, "", { location: `https://${API}/login` });
    return send(302, "", { location: `https://${LOGIN}/u/login/identifier` });
  }
  if (host === API && url.pathname === "/login") return send(200, second);
  if (host === LOGIN && url.pathname === "/u/login/identifier")
    return request.method === "GET"
      ? send(200, first)
      : send(302, "", { location: "/u/login/password" });
  if (host === LOGIN && url.pathname === "/u/login/password") {
    if (request.method === "GET") return send(200, second);
    if (name === "refused") return send(400, second);
    if (name === "blocked") return send(429, second);
    if (name === "down") return send(503, second);
    if (name === "bare") return send(429, "Too many requests");
    if (name === "walled") return send(403, "<h1>Request blocked</h1>");
    // A page here hands out a token itself. It must not be taken.
    if (name === "own_token")
      return send(
        200,
        '<script>fetch("/oauth/token", { method: "POST" }).then(() => (location = "/done"))</script>',
      );
    return send(302, "", {
      location: `https://${API}/login/oauth2/code/auth0`,
    });
  }
  if (host === LOGIN && url.pathname === "/oauth/token")
    return send(
      200,
      '{"access_token":"made-up-token-from-elsewhere","token_type":"Bearer"}',
      { "content-type": "application/json" },
    );
  if (host === API && url.pathname === "/login/oauth2/code/auth0")
    return send(302, "", {
      location: back ?? `https://${APP}/authorize?code=made-up-code-1&state=x`,
    });
  // Any other page ends the case at once, instead of at the sign-in's own time limit.
  return send(404);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

// Send the login hosts here. The web app's name still does not resolve.
let rules = "";
const local = `127.0.0.1:${server.address().port}`;
const browser = {
  launch(options) {
    rules = options.args.join(" ");
    return chromium.launch({
      ...options,
      args: [
        `--host-resolver-rules=MAP ${API}:443 ${local}, MAP ${LOGIN}:443 ${local}, MAP * ~NOTFOUND`,
        "--ignore-certificate-errors",
      ],
    });
  },
};
const result = await signIn(
  EMAIL.toLowerCase(),
  "made-up-password",
  [["JSESSIONID", "abc123"]],
  browser,
).then(
  (code) => ({ code }),
  (error) => ({ error: error.message }),
);
server.closeAllConnections();
server.close();
process.stdout.write(JSON.stringify({ ...result, seen, rules }));
