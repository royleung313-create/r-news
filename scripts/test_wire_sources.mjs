// R! News 唯讀美聯社（AP News）借道抓源實測腳本
// 100% 唯讀：不寫入 news.json、不改動 ver 3.8、不消耗任何 Gemini/Groq API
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
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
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

function parseRssBasic(xmlText, limit = 12) {
  const out = [];
  const items = (xmlText || "").match(/<item[\s\S]*?<\/item>/gi) || [];
  for (const raw of items) {
    const title = stripHtmlTags(extractXmlTag(raw, "title"));
    const link = unwrapRedirectUrl(extractXmlTag(raw, "link"));
    const pubDate = extractXmlTag(raw, "pubDate") || extractXmlTag(raw, "dc:date");
    const desc = stripHtmlTags(extractXmlTag(raw, "description"));
    if (!title || !link) continue;
    out.push({ title, link, pubDate, desc });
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

function cleanSyndicatorPrefix(text) {
  if (!text) return "";
  // 清理 AOL/Yahoo 首段偶見嘅 "0 Share ... UTC" 分享與時間列
  return text
    .replace(/^\d+\s+Share\s+(?:By\s+[^,]+(?:,\s*[^,]+)*\s+)?(?:Updated\s+)?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),?\s+[A-Za-z]+\s+\d{1,2},\s+\d{4}\s+at\s+\d{1,2}:\d{2}\s*(?:AM|PM)\s+(?:UTC|GMT|EST|EDT|PST|PDT)\s*/i, "")
    .trim();
}

function extractArticleParagraphs(html, maxParas = 12) {
  if (!html) return [];
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|header|nav|footer|aside|figure|figcaption|iframe|noscript|blockquote)[\s\S]*?<\/\1>/gi, "");

  // 優先嘗試 Yahoo/AOL 常見正文容器，再回退 <article>
  const bodyContainer =
    cleaned.match(/<div[^>]+class=["'][^"']*caas-body[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<(?:div|section)[^>]+class=["'][^"']*(?:caas-footer|caas-readmore|caas-share)/i) ||
    cleaned.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  const block = bodyContainer ? bodyContainer[1] : cleaned;

  const junkRe = /(All rights reserved|Privacy Policy|Terms of Use|Subscribe to|Sign up for|Newsletter|Cookie|Click here to|Download the app|Read more:|Watch:|Follow us|Copyright ©|Advertisement|This material may not be published|Associated Press text, photo|Our Standards: The Thomson Reuters|Copyright \d{4} The Associated Press|___\s*Follow AP)/i;

  const paras = [];
  const pRe = /<p[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = pRe.exec(block)) !== null) {
    let t = cleanSyndicatorPrefix(stripHtmlTags(m[1]));
    // 跳過純記者署名短行
    if (/^By\s+[A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+){0,6}$/.test(t)) continue;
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
        const split = body.split(/\n+/).map(s => cleanSyndicatorPrefix(s.trim())).filter(s => s.length >= 35 && !junkRe.test(s));
        if (split.length > paras.length) return split.slice(0, maxParas);
      } catch {}
    }
  }
  return paras;
}

function verifyApCredit(html, paras) {
  const head = (html.match(/<head[\s\S]*?<\/head>/i) || [""])[0];
  const ld = (html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || []).join(" ");
  const attr = (html.match(/<div[^>]+class=["'][^"']*(?:caas-attr|byline|provider)[^"']*["'][^>]*>[\s\S]{0,1800}<\/div>/gi) || []).join(" ");
  const leadText = (paras || []).slice(0, 2).join(" ");

  const hasApInLd = /"(?:provider|publisher|author|sourceOrganization|creator)"\s*:\s*(?:\[?\s*\{[^}]*Associated Press|"Associated Press"|"The Associated Press")/i.test(ld);
  const hasApDateline = /\(AP\)\s*[—–-]/.test(leadText) || /\(AP\)\s*[—–-]/.test(html.slice(0, 35000));
  const hasApByline = /\b(?:By\s+(?:The\s+)?Associated Press|Associated Press\s+writer)\b/i.test(attr + " " + head + " " + html.slice(0, 25000)) ||
                      /alt=["'][^"']*Associated Press[^"']*["']/i.test(attr);

  const nonApProvider = /"(?:provider|publisher|author)"\s*:\s*\{[^}]*(?:Reuters|AFP|Agence France-Presse|The Guardian|CNN|USA Today|Bloomberg|Fox News|NBC News|CBS News|HuffPost|BuzzFeed|Daily Mail|Business Insider|Politico|Axios|Newsweek|People|Entertainment Weekly)/i.test(ld);

  if (hasApInLd || hasApDateline) {
    return { isAp: true, reason: hasApInLd ? "strict JSON-LD AP" : "AP dateline (AP) —" };
  }
  if (hasApByline && !nonApProvider) {
    return { isAp: true, reason: "verified AP byline" };
  }
  if (nonApProvider) {
    return { isAp: false, reason: "non-AP provider in JSON-LD" };
  }
  return { isAp: false, reason: "no AP credit found" };
}

async function testFeed({ label, feedUrl, sampleLimit = 6 }) {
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

  const items = parseRssBasic(res.text, 12);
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

    const paras = extractArticleParagraphs(page.text, 12);
    const credit = verifyApCredit(page.text, paras);
    const totalChars = paras.join("\n\n").length;
    const pub = extractPublishTime(page.text);

    if (credit.isAp) stats.verified++;
    const isFull = credit.isAp && paras.length >= 3 && totalChars >= 500;
    if (isFull) stats.fullText++;

    const tag = isFull ? "✅ 長文達標" : (credit.isAp ? "⚠️ 偏短" : "⏭️ 非 AP 署名");
    console.log(`  [${stats.tested}] ${tag} | ${credit.reason} | ${paras.length}段 / ${totalChars}字 | pub=${pub || "N/A"}`);
    console.log(`      標題: ${it.title.slice(0, 85)}`);
    console.log(`      網址: ${page.finalUrl.slice(0, 95)}`);
    if (paras[0]) console.log(`      首段: ${paras[0].slice(0, 115)}...`);
  }

  return stats;
}

async function main() {
  console.log("🚀 R! News 美聯社（AP News）借道抓源唯讀實測開始");
  console.log("時間 (UTC):", new Date().toISOString());

  const tests = [
    {
      label: "AOL News (Google RSS → Associated Press)",
      feedUrl: "https://news.google.com/rss/search?q=site:aol.com+%22Associated+Press%22+world+when:2d&hl=en-US&gl=US&ceid=US:en",
      sampleLimit: 6
    },
    {
      label: "AOL News (Bing RSS → Associated Press)",
      feedUrl: "https://www.bing.com/news/search?q=site:aol.com+%22Associated+Press%22+world&setmkt=en-US&format=rss",
      sampleLimit: 6
    },
    {
      label: "Yahoo News (Google RSS → Associated Press)",
      feedUrl: "https://news.google.com/rss/search?q=(site:news.yahoo.com+OR+site:yahoo.com/news)+%22Associated+Press%22+world+when:2d&hl=en-US&gl=US&ceid=US:en",
      sampleLimit: 6
    },
    {
      label: "Yahoo News (Bing RSS → Associated Press)",
      feedUrl: "https://www.bing.com/news/search?q=site:yahoo.com+%22Associated+Press%22+world&setmkt=en-US&format=rss",
      sampleLimit: 6
    },
    {
      label: "ABC News International Wire (Google RSS → AP)",
      feedUrl: "https://news.google.com/rss/search?q=site:abcnews.go.com/International/wireStory+when:2d&hl=en-US&gl=US&ceid=US:en",
      sampleLimit: 6
    }
  ];

  const summary = [];
  for (const t of tests) {
    summary.push(await testFeed(t));
  }

  console.log("\n============================================================");
  console.log("📊 美聯社（AP News）借道實測總結（純唯讀，未改動任何正式檔案）");
  console.log("------------------------------------------------------------");
  for (const s of summary) {
    console.log(
      `${s.label}\n` +
      `  Feed HTTP=${s.feedStatus} | RSS見 ${s.rssCount} 條 | 抽測 ${s.tested} | 暢通(200) ${s.ok200} | 擋牆 ${s.blocked} | 驗明 AP ${s.verified} | 長文達標(>=3段/500字) ${s.fullText}`
    );
  }
  console.log("============================================================");
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
