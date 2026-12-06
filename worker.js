// 仕組みを基礎から（ITAIST） — Cloudflare Worker
// 静的アセット配信 + /api/episodes を Supabase REST へプロキシする
// + /audio/<file> で muse.ai 上の音声を同一オリジン経由で中継する
//   （ブラウザから muse.ai へ直接アクセスすると再生エラーになるため、
//     Range リクエストを転送して Worker 経由で配信する）

const MEDIA_BASE =
  "https://muse.ai/podcasts/media/1348389855035184/f5b976a3-34bb-4203-99e6-287bc402ce67/";
const AUDIO_FILE_RE =
  /^ep-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp3$/;

async function handleAudio(request, file) {
  if (!AUDIO_FILE_RE.test(file)) {
    return json({ error: "not_found" }, 404);
  }
  const headers = {};
  const range = request.headers.get("range");
  if (range) headers.range = range;
  const ifRange = request.headers.get("if-range");
  if (ifRange) headers["if-range"] = ifRange;
  let upstream;
  try {
    upstream = await fetch(MEDIA_BASE + file, {
      method: request.method,
      headers,
    });
  } catch (e) {
    return json({ error: "upstream_unreachable" }, 502);
  }
  const out = new Headers();
  for (const h of [
    "content-type",
    "content-length",
    "content-range",
    "accept-ranges",
    "etag",
    "last-modified",
  ]) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  out.set("cache-control", "public, max-age=86400");
  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers: out,
  });
}

const SUPABASE_URL = "https://ngsfugndmboqquyksnwr.supabase.co";
const SUPABASE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5nc2Z1Z25kbWJvcXF1eWtzbndyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg3NTQyNTgsImV4cCI6MjA5NDMzMDI1OH0.Bj6mvl_QskSnBOS8-GEB6eI9iqZxtfT9M_FTO6nPM6w";

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

async function handleEpisodes() {
  const url =
    SUPABASE_URL +
    "/rest/v1/podcast_episodes?select=*&order=number.desc";
  const res = await fetch(url, {
    headers: {
      apikey: SUPABASE_KEY,
      authorization: "Bearer " + SUPABASE_KEY,
      accept: "application/json",
    },
  });
  if (!res.ok) {
    return json(
      { error: "supabase_error", status: res.status },
      502
    );
  }
  const data = await res.json();
  return json(data, 200, {
    "cache-control": "public, s-maxage=300, stale-while-revalidate=60",
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      if (url.pathname === "/api/episodes" && request.method === "GET") {
        return handleEpisodes();
      }
      return json({ error: "not_found" }, 404);
    }

    if (
      url.pathname.startsWith("/audio/") &&
      (request.method === "GET" || request.method === "HEAD")
    ) {
      return handleAudio(request, url.pathname.slice("/audio/".length));
    }

    return env.ASSETS.fetch(request);
  },
};
