// R! News 唯讀外電抓源實測腳本（不寫入 news.json、不觸碰現有系統、不消耗任何翻譯 API）
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

async function safeFetch(url, options = {}, timeoutMs = 12000) {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      ...options
    });
    const text = await res.text();
    return { status: res.status, finalUrl: res.url || url, text };
  } catch (e) {
    return { status: 0, finalUrl: url, text: "", error: e?.message || "timeout/network" };
  }
}

function decodeHtmlEntities(str) {
  if (!str) return "";
  return str
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#8230;/g, "...")
    .replace(/&#(\d+);/g, (_, c) => String.fromCharCode(parseInt(c, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, c) => String.fromCharCode(parseInt(c, 16)));
}

function stripHtmlTags(str) {
  return decodeHtmlEntities((str || "").replace(/<!--[\s\S]*?-->/g, " ").replace(/<\/?[a-zA-Z][^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function extractXmlTag(xml, tag) {
  const m = xml.match(new RegExp("<" + tag + "[^>]*>([\\s\\S]*?)<\\/" + tag + ">", "i"));
  return m ? decodeHtmlEntities(m[1].trim().replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, "$1")).trim() : "";
}

function unwrapRedirectUrl(url) {
  if (!url) return "";
  const m = url.match(/[?&]url=([^&]+)/i);
  if (m && m[1]) {
    try { return decodeURIComponent(m[1]); } catch {}
  }
  return url.trim();
}

function parseRssBasic(xmlText, limit = 10) {
  const out = [];
  const items = (xmlText || "").match(/<item[\s\S]*?<\/item>/gi) || [];
  for (const raw of items) {
    const title = stripHtmlTags(extractXmlTag(raw, "title"));
    const link = unwrapRedirectUrl(extractXmlTag(raw, "link"));
    const pubDate = extractXmlTag(raw, "pubDate") || extractXmlTag(raw, "dc:date");
    const desc = stripHtmlTags(extractXmlTag(raw, "description"));
    if (!title || !link) continue;
    out.push({ title, link, pubDate, desc, rawItem: raw });
    if (out.length >= limit) break;
  }
  return out;
}

async function resolveGoogleNewsUrl(url) {
  if (!url || !url.includes("news.google.com")) return url;
  const m = url.match(/\/articles\/([a-zA-Z0-9_-]+)/);
  if (!m || !m[1]) return url;
  const articleId = m[1];
  const pageRes = await safeFetch("https://news.google.com/rss/articles/" + articleId, {
    headers: { "User-Agent": BROWSER_UA }
  }, 10000);
  if (pageRes.status !== 200) return url;
  const sgMatch = pageRes.text.match(/data-n-a-sg=["']([^"']+)["']/);
  const tsMatch = pageRes.text.match(/data-n-a-ts=["']([^"']+)["']/);
  if (!sgMatch || !tsMatch) return url;

  const innerPayload = [
    "garturlreq",
    [["en-US", "US", ["FINANCE_TOP_INDICES", "WEB_TEST_1_0_0"], null, null, 1, 1, "US:en", null, 480, null, null, null, null, null, 0, 1], "en-US", "US", 1, [2, 4, 8], 1, 1, null, 0, 0, null, 0],
    articleId,
    Number(tsMatch[1]),
    sgMatch[1]
  ];
  const fReq = [[["Fbv4je", JSON.stringify(innerPayload), null, "generic"]]];
  const rpcRes = await safeFetch("https://news.google.com/_/DotsSplashUi/data/batchexecute?rpcids=Fbv4je", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      "User-Agent": BROWSER_UA
    },
    body: "f.req=" + encodeURIComponent(JSON.stringify(fReq))
  }, 10000);
  if (rpcRes.status !== 200) return url;
  const urlMatch = rpcRes.text.replace(/\\"/g, '"').replace(/\\\\/g, "\\").match(/\["garturlres","(https?:\/\/[^"]+)"/);
  return (urlMatch && urlMatch[1]) ? urlMatch[1] : url;
}

function detectBlockOrConsent(html) {
  const head = (html || "").slice(0, 8000);
  if (/consent\.yahoo\.com|guce\.yahoo\.com|guce\.aol\.com|Before you continue|Continue to (?:Yahoo|AOL)/i.test(head)) {
    return "CONSENT_WALL";
  }
  if (/Just a moment\.\.\.|cf-browser-verification|Enable JavaScript and cookies to continue|Attention Required! \| Cloudflare/i.test(head)) {
    return "CLOUDFLARE_WALL";
  }
  if (/captcha-delivery\.com|datadome|Access Denied|You don't have permission to access/i.test(head)) {
    return "WAF_BLOCK";
  }
  return "";
}

function extractPublishTime(html) {
  const patterns = [
    /<meta[^>]+(?:property|name|itemprop)=["'](?:article:published_time|pubdate|datePublished)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name|itemprop)=["'](?:article:published_time|pubdate|datePublished)["']/i,
    /"datePublished"\s*:\s*"([^"]+)"/i,
    /<time[^>]+datetime=["']([^"']+)["']/i
  ];
  for (const r of patterns) {
    const m = (html || "").match(r);
    if (m && m[1]) return m[1].trim();
  }
  return "";
}

function extractArticleParagraphs(html, maxParas = 12) {
  if (!html) return [];
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|header|nav|footer|aside|figure|figcaption|iframe|noscript|blockquote)[\s\S]*?<\/\1>/gi, "");

  const scopeMatch = cleaned.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  const block = scopeMatch ? scopeMatch[1] : cleaned;

  const junkRe = /(All rights reserved|Privacy Policy|Terms of Use|Subscribe to|Sign up for|Newsletter|Cookie|Click here to|Download the app|Read more:|Watch:|Follow us|Copyright ©|Advertisement|This material may not be published|Associated Press text, photo|Our Standards: The Thomson Reuters)/i;

  const paras = [];
  const pRe = /<p[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = pRe.exec(block)) !== null) {
    const t = stripHtmlTags(m[1]);
    if (t.length < 35 || junkRe.test(t)) continue;
    if (!paras.includes(t)) paras.push(t);
    if (paras.length >= maxParas) break;
  }

  // Fallback: JSON-LD articleBody
  if (paras.length < 2) {
    const ldMatch = html.match(/"articleBody"\s*:\s*"((?:[^"\\]|\\.)*)"/i);
    if (ldMatch && ldMatch[1]) {
      try {
        const body = JSON.parse('"' + ldMatch[1] + '"');
        const split = body.split(/\n+/).map(s => s.trim()).filter(s => s.length >= 35 && !junkRe.test(s));
        if (split.length > paras.length) return split.slice(0, maxParas);
      } catch {}
    }
  }
  return paras;
}

function verifyReutersOnAol(html) {
  const head = (html.match(/<head[\s\S]*?<\/head>/i) || [""])[0];
  const ld = (html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || []).join(" ");
  const attr = (html.match(/<div[^>]+class=["'][^"']*(?:caas-attr|byline|provider)[^"']*["'][^>]*>[\s\S]{0,1500}<\/div>/gi) || []).join(" ");
  const metaArea = head + " " + ld + " " + attr;

  const nonReutersProvider = /"(?:provider|publisher|author)"\s*:\s*\{[^}]*(?:The Guardian|CNN|USA Today|Associated Press|Bloomberg|Fox News|NBC News|CBS News|ABC News|HuffPost|BuzzFeed|Daily Mail|Business Insider|Politico|Axios)/i.test(ld);
  if (nonReutersProvider && !/"(?:provider|publisher|author)"\s*:\s*\{[^}]*Reuters/i.test(ld)) {
    return { isReuters: false, reason: "non-Reuters provider in JSON-LD" };
  }
  const hasReuters = /"(?:provider|publisher|author)"\s*:\s*\{[^}]*Reuters/i.test(ld) ||
                     /\b(?:By\s+Reuters|\(Reuters\)|reuters\.com)\b/i.test(metaArea + " " + html.slice(0, 25000)) ||
                     /alt=["'][^"']*Reuters[^"']*["']/i.test(attr);
  return { isReuters: hasReuters, reason: hasReuters ? "verified Reuters credit" : "no Reuters credit found" };
}

function verifyReutersOnCna(html) {
  // CNA 會在文尾或結構化資料標註 "Source: Reuters"（而自家原創為 "Source: CNA"）
  const ld = (html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || []).join(" ");
  const plain = stripHtmlTags(html);

  const isSourceReuters = /\bSource\s*:\s*Reuters\b/i.test(plain) ||
                          /"source"\s*:\s*"Reuters"/i.test(html) ||
                          /"author"\s*:\s*\[?\s*\{\s*"@type"\s*:\s*"Organization"\s*,\s*"name"\s*:\s*"Reuters"/i.test(ld);
  const isSourceCna = /\bSource\s*:\s*CNA\b/i.test(plain);
  const isSourceAfp = /\bSource\s*:\s*AFP\b/i.test(plain);

  if (isSourceReuters && !isSourceCna) {
    return { isReuters: true, reason: "strict Source: Reuters" };
  }
  if (isSourceCna) return { isReuters: false, reason: "CNA original (skip)" };
  if (isSourceAfp) return { isReuters: false, reason: "AFP wire (skip)" };
  return { isReuters: false, reason: "unverified / non-Reuters source" };
}

async function testFeed({ label, feedUrl, mode, sampleLimit = 6 }) {
  console.log("\n============================================================");
  console.log(`🧪 [${label}]`);
  console.log(`Feed: ${feedUrl}`);

  const res = await safeFetch(feedUrl, {
    headers: {
      "User-Agent": BROWSER_UA,
      "Accept": "application/rss+xml, application/xml, text/xml, text/html, */*",
      "Accept-Language": "en-US,en;q=0.9"
    }
  }, 15000);

  console.log(`Feed HTTP=${res.status}, bytes=${(res.text || "").length}`);
  if (res.status !== 200 || !res.text) {
    console.log(`❌ Feed 抓取失敗 (${res.error || "non-200"})`);
    return { label, feedStatus: res.status, rssCount: 0, tested: 0, ok200: 0, verified: 0, fullText: 0, blocked: 0 };
  }

  let items = [];
  if (mode === "ap_hub") {
    const linkSet = new Set();
    const re = /href=["'](https?:\/\/apnews\.com\/article\/[a-z0-9-]+)["']/gi;
    let m;
    while ((m = re.exec(res.text)) !== null) {
      if (!linkSet.has(m[1])) {
        linkSet.add(m[1]);
        items.push({ title: m[1].split("/article/")[1].slice(0, 60), link: m[1] });
      }
      if (items.length >= 20) break;
    }
  } else {
    items = parseRssBasic(res.text, mode === "cna_reuters" ? 20 : 12);
  }

  console.log(`發現條目數：${items.length}（抽測前 ${Math.min(sampleLimit, items.length)} 篇）`);

  const stats = { label, feedStatus: res.status, rssCount: items.length, tested: 0, ok200: 0, verified: 0, fullText: 0, blocked: 0 };

  for (const it of items.slice(0, sampleLimit)) {
    stats.tested++;
    let targetUrl = it.link;
    if (targetUrl.includes("news.google.com")) {
      targetUrl = await resolveGoogleNewsUrl(targetUrl);
    }

    const page = await safeFetch(targetUrl, {
      headers: {
        "User-Agent": BROWSER_UA,
        "Accept-Language": "en-US,en;q=0.9"
      }
    }, 15000);

    const wall = detectBlockOrConsent(page.text);
    if (page.status !== 200 || wall) {
      stats.blocked++;
      console.log(`  [${stats.tested}] ❌ HTTP=${page.status} ${wall || page.error || ""} | ${targetUrl.slice(0, 85)}`);
      continue;
    }
    stats.ok200++;

    let credit = { isReuters: true, reason: "AP direct" };
    if (mode === "aol_reuters") credit = verifyReutersOnAol(page.text);
    if (mode === "cna_reuters") credit = verifyReutersOnCna(page.text);

    const paras = extractArticleParagraphs(page.text, 12);
    const totalChars = paras.join("\n\n").length;
    const pub = extractPublishTime(page.text);

    if (credit.isReuters) stats.verified++;
    const isFull = credit.isReuters && paras.length >= 3 && totalChars >= 500;
    if (isFull) stats.fullText++;

    const tag = isFull ? "✅ 長文達標" : (credit.isReuters ? "⚠️ 偏短" : "⏭️ 非目標署名");
    console.log(`  [${stats.tested}] ${tag} | ${credit.reason} | ${paras.length}段 / ${totalChars}字 | pub=${pub || "N/A"}`);
    console.log(`      標題: ${it.title.slice(0, 85)}`);
    console.log(`      網址: ${page.finalUrl.slice(0, 95)}`);
    if (paras[0]) console.log(`      首段: ${paras[0].slice(0, 110)}...`);
  }

  return stats;
}

async function main() {
  console.log("🚀 R! News 外電抓源唯讀實測開始（GitHub Actions 實機環境）");
  console.log("時間 (UTC):", new Date().toISOString());

  const tests = [
    // 1. AOL News（轉載路透社）
    {
      label: "AOL News (Google RSS → Reuters)",
      feedUrl: "https://news.google.com/rss/search?q=site:aol.com+Reuters+world+when:2d&hl=en-US&gl=US&ceid=US:en",
      mode: "aol_reuters",
      sampleLimit: 6
    },
    {
      label: "AOL News (Bing RSS → Reuters)",
      feedUrl: "https://www.bing.com/news/search?q=site:aol.com+Reuters+world&setmkt=en-US&format=rss",
      mode: "aol_reuters",
      sampleLimit: 6
    },

    // 2. 新加坡 CNA（嚴格驗明 Source: Reuters）
    {
      label: "新加坡 CNA (官方 World RSS → 驗明 Reuters)",
      feedUrl: "https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6311",
      mode: "cna_reuters",
      sampleLimit: 10
    },
    {
      label: "新加坡 CNA (官方 Latest RSS → 驗明 Reuters)",
      feedUrl: "https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml",
      mode: "cna_reuters",
      sampleLimit: 10
    },
    {
      label: "新加坡 CNA (Bing RSS → 驗明 Reuters)",
      feedUrl: "https://www.bing.com/news/search?q=site:channelnewsasia.com+%22Source:+Reuters%22+world&setmkt=en-US&format=rss",
      mode: "cna_reuters",
      sampleLimit: 6
    },

    // 3. 美聯社 AP News
    {
      label: "美聯社 AP News (官網 World Hub 直連)",
      feedUrl: "https://apnews.com/world-news",
      mode: "ap_hub",
      sampleLimit: 6
    },
    {
      label: "美聯社 AP News (Google RSS)",
      feedUrl: "https://news.google.com/rss/search?q=site:apnews.com/article+world+when:1d&hl=en-US&gl=US&ceid=US:en",
      mode: "ap_rss",
      sampleLimit: 6
    },
    {
      label: "美聯社 AP News (Bing RSS)",
      feedUrl: "https://www.bing.com/news/search?q=site:apnews.com/article+world&setmkt=en-US&format=rss",
      mode: "ap_rss",
      sampleLimit: 6
    }
  ];

  const summary = [];
  for (const t of tests) {
    summary.push(await testFeed(t));
  }

  console.log("\n============================================================");
  console.log("📊 實測總結（純唯讀，未改動任何正式檔案）");
  console.log("------------------------------------------------------------");
  for (const s of summary) {
    console.log(
      `${s.label}\n` +
      `  Feed HTTP=${s.feedStatus} | RSS見 ${s.rssCount} 條 | 抽測 ${s.tested} | 暢通(200) ${s.ok200} | 擋牆 ${s.blocked} | 驗明目標 ${s.verified} | 長文達標(>=3段/500字) ${s.fullText}`
    );
  }
  console.log("============================================================");
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
