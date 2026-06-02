/**
 * YouTube OAuth 2.0 flow using local loopback server.
 * Caches refresh token in ~/.config/auto-speech/youtube-token.json.
 *
 * Setup (one-time):
 *   1. Go to https://console.cloud.google.com/apis/credentials
 *   2. Create OAuth 2.0 Client ID (type: Desktop)
 *   3. Download JSON, save to: ~/.config/auto-speech/youtube-client.json
 *   4. Enable YouTube Data API v3 in your project
 *   5. Run: npx auto-speech youtube-login
 */
import { OAuth2Client } from "google-auth-library";
import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { createServer } from "node:http";

const CONFIG_DIR = join(homedir(), ".config", "auto-speech");
const CLIENT_FILE = join(CONFIG_DIR, "youtube-client.json");
const TOKEN_FILE = join(CONFIG_DIR, "youtube-token.json");

const SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.force-ssl", // required for captions.insert
];

interface ClientConfig {
  installed?: { client_id: string; client_secret: string; redirect_uris?: string[] };
  web?: { client_id: string; client_secret: string; redirect_uris?: string[] };
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function loadClient(): Promise<{ client_id: string; client_secret: string }> {
  if (!(await fileExists(CLIENT_FILE))) {
    throw new Error(
      `YouTube OAuth client not configured.\n` +
      `  1. Go to https://console.cloud.google.com/apis/credentials\n` +
      `  2. Create OAuth 2.0 Client ID (type: Desktop app)\n` +
      `  3. Download JSON and save it to:\n     ${CLIENT_FILE}\n` +
      `  4. Enable YouTube Data API v3 in your Google Cloud project\n` +
      `  5. Re-run: npx auto-speech youtube-login`,
    );
  }
  const cfg: ClientConfig = JSON.parse(await readFile(CLIENT_FILE, "utf-8"));
  const installed = cfg.installed ?? cfg.web;
  if (!installed) {
    throw new Error(`Invalid client config: ${CLIENT_FILE} (expected 'installed' or 'web' key)`);
  }
  return { client_id: installed.client_id, client_secret: installed.client_secret };
}

async function loadToken(): Promise<any | null> {
  if (!(await fileExists(TOKEN_FILE))) return null;
  return JSON.parse(await readFile(TOKEN_FILE, "utf-8"));
}

async function saveToken(token: any): Promise<void> {
  await mkdir(dirname(TOKEN_FILE), { recursive: true });
  await writeFile(TOKEN_FILE, JSON.stringify(token, null, 2));
}

/**
 * Run interactive OAuth flow via browser. Saves refresh token to disk.
 * Spawns a local HTTP server on port 47891 to receive the OAuth callback.
 */
export async function loginYouTube(): Promise<void> {
  const { client_id, client_secret } = await loadClient();
  const port = 47891;
  const redirectUri = `http://localhost:${port}/callback`;

  const oauth2 = new OAuth2Client({
    clientId: client_id,
    clientSecret: client_secret,
    redirectUri,
  });

  const authUrl = oauth2.generateAuthUrl({
    access_type: "offline",
    scope: SCOPES,
    prompt: "consent",
  });

  console.log("\n╔════════════════════════════════════════════════════════════╗");
  console.log("║  YouTube OAuth — Login Required                            ║");
  console.log("╚════════════════════════════════════════════════════════════╝\n");
  console.log("Opening browser to:\n  " + authUrl + "\n");

  // Open browser
  const { spawn } = await import("node:child_process");
  const opener =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  spawn(opener, [authUrl], { stdio: "ignore", detached: true }).unref();

  // Local server to receive callback
  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "", `http://localhost:${port}`);
      if (url.pathname !== "/callback") {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const code = url.searchParams.get("code");
      const error = url.searchParams.get("error");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      if (error) {
        res.end(`<h1>Auth failed</h1><pre>${error}</pre>`);
        server.close();
        reject(new Error(`OAuth error: ${error}`));
        return;
      }
      if (!code) {
        res.end(`<h1>No code received</h1>`);
        server.close();
        reject(new Error("No code in callback"));
        return;
      }
      res.end(
        `<h1 style="font-family: -apple-system, sans-serif">✓ Authentication successful</h1>` +
          `<p>You can close this window and return to the terminal.</p>`,
      );
      server.close();
      resolve(code);
    });
    server.listen(port);
  });

  console.log("Exchanging code for tokens...");
  const { tokens } = await oauth2.getToken(code);
  await saveToken(tokens);
  console.log(`✓ Token saved to ${TOKEN_FILE}`);
  console.log(`  You can now upload videos: npx auto-speech publish-youtube <video.mp4>\n`);
}

/**
 * Get an authenticated OAuth2Client for YouTube uploads.
 * Auto-refreshes access token using stored refresh token.
 */
export async function getYouTubeAuth(): Promise<OAuth2Client> {
  const { client_id, client_secret } = await loadClient();
  const token = await loadToken();
  if (!token) {
    throw new Error(
      `Not logged in to YouTube.\n  Run: npx auto-speech youtube-login`,
    );
  }
  const oauth2 = new OAuth2Client({ clientId: client_id, clientSecret: client_secret });
  oauth2.setCredentials(token);
  // Refresh tokens are written back automatically when access token expires
  oauth2.on("tokens", (newTokens) => {
    const merged = { ...token, ...newTokens };
    void saveToken(merged);
  });
  return oauth2;
}

export async function logoutYouTube(): Promise<void> {
  const { unlink } = await import("node:fs/promises");
  if (await fileExists(TOKEN_FILE)) {
    await unlink(TOKEN_FILE);
    console.log(`✓ Removed ${TOKEN_FILE}`);
  } else {
    console.log("Not logged in.");
  }
}
