import fs from "node:fs";

const APP_VERSION = "ver 3.10";
const MAX_TOTAL_NEWS = 280;
const MAX_NEWS_AGE_MS = 60 * 60 * 60 * 1000;
const BREAKING_WINDOW_MS = 8 * 60 * 60 * 1000;

const BLACKLIST_KEYWORDS = [
  "大公報", "大公網", "文匯報", "文匯網", "TVB", "無綫新聞", "無線新聞",
  "點新聞", "星島", "巴士的報", "港人講地", "橙新聞", "HKG報", "東方日報", "東網", "on.cc",
  "中天", "TVBS", "中時", "中國時報", "旺報", "聯合報", "聯合新聞網",
  "新華社", "人民日報", "環球時報", "央視", "觀察者網", "中新社", "中國新聞網",
  "BuzzFeed", "Bored Panda", "boredpanda", "YourTango", "Best Life",
  "Delish", "Tasting Table", "Eat This, Not That", "Page Six",
  "dailymail.co.uk", "thesun.co.uk", "mirror.co.uk", "huffpost.com", "parade.com",
  "Media OutReach Newswire", "Media OutReach", "PR Newswire", "美通社",
  "Business Wire", "GlobeNewswire", "ACCESSWIRE", "ACN Newswire", "EQS News", "Cision"
];

const VIDEO_ONLY_PROGRAMS = [
  "科腦噏", "財經DNA", "窩輪攻略", "一期一匯", "大行報告", "講清講楚", "有理有得傾",
  "【重溫】", "[重溫]", "新聞天地", "千禧年代", "自由風自由Phone", "星期六問責", "講東講西",
  "每日樓市", "灣區快拍", "樓盤傳真", "衍生財智", "財智", "一線搜查", "小事大意義",
  "至FIT男女", "看神州", "神州進擊", "日日有樓睇", "周末樓市", "有線財經", "賽事精華",
  "自由說新聞", "自由追新聞", "新聞360", "官我什麼事",
  "我愛你之後", "戀愛1/2", "｜節目", "| 節目", "903 AllStar", "AllStar 籃球賽",
  "PURDORI呈獻", "足本版上線", "校園熱身賽", "節目重溫", "叱咤樂壇", "雷霆881", "剩返痛先感受到自己",
  "FINTERVIEW", "【FINTERVIEW】",
  "壞合集", "精華合集", "事前籌備篇"
];

const BREAKING_VIP_KEYWORDS = [
  "突發", "快訊", "最新", "不斷更新", "急症", "送院", "昏迷", "墮樓", "墮海", "墮下",
  "三級火", "四級火", "五級火", "大火", "火警", "火災", "爆炸", "爆水管", "救援", "消防", "車禍",
  "相撞", "翻側", "天文台", "風球", "黑雨", "紅雨", "警告", "地震", "海嘯", "襲擊",
  "身亡", "不治", "斃命", "槍擊", "空難", "裁定", "判囚", "罪成", "施政報告", "預算案",
  "停課", "停工", "港鐵故障", "全線停駛", "延誤"
];

const HIGH_ALERT_BREAKING_REGEX = /(^突發|^【突發】|^快訊|^【快訊】|突發[｜|:：！!\s]|快訊[｜|:：！!\s]|三級火|四級火|五級火|黑雨|黑色暴雨|紅雨|紅色暴雨|八號烈風|八號風球|九號烈風|九號風球|十號颶風|十號風球|極端情況|大地震|海嘯警報|恐襲|恐怖襲擊|空難|墜機|槍擊案|嚴重車禍|連環相撞|全線停駛|港鐵故障|宣佈停課|宣布停課|戒嚴|宣戰|導彈襲擊|空襲|遇刺|爆炸案|大樓倒塌|塌樓|墮海|沉船)/i;

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1";

const sleep = ms => new Promise(r => setTimeout(r, ms));

let geminiDisabled = false;
let geminiFailCount = 0;
let workingGeminiEndpoint = null;
let groqDisabled = false;
let groqFailCount = 0;
let workingGroqModel = null;
let gMobileDisabled = false;
let clients5Disabled = false;
const engineStats = { gemini: 0, groq: 0, gmobile: 0, clients5: 0, mymemory: 0 };
const translateHealth = {
  newlyTranslated: 0,
  reusedCache: 0,
  totalForeign: 0,
  gemini: {
    configured: false,
    model: "gemini-3.5-flash-lite",
    calls: 0,
    ok: 0,
    fail: 0,
    lastStatus: 0
  },
  groq: {
    configured: false,
    model: "openai/gpt-oss-120b",
    calls: 0,
    ok: 0,
    fail: 0,
    lastStatus: 0
  },
  fallback: {
    clients5: { ok: 0, limited: false, lastStatus: 0 },
    gmobile: { ok: 0, limited: false, lastStatus: 0 },
    mymemory: { ok: 0, lastStatus: 0 }
  }
};

function getHkParts(ts) {
  const d = new Date(ts + 8 * 60 * 60 * 1000);
  const pad = n => String(n).padStart(2, "0");
  return {
    y: d.getUTCFullYear(),
    m: pad(d.getUTCMonth() + 1),
    day: pad(d.getUTCDate()),
    h: pad(d.getUTCHours()),
    min: pad(d.getUTCMinutes()),
    s: pad(d.getUTCSeconds())
  };
}

function formatHkShort(ts) {
  const p = getHkParts(ts);
  return `${p.m}/${p.day} ${p.h}:${p.min}`;
}

function formatHkFull(ts) {
  const p = getHkParts(ts);
  return `${p.y}-${p.m}-${p.day} ${p.h}:${p.min}:${p.s}`;
}

async function safeFetch(url, options = {}, timeoutMs = 12000) {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      ...options
    });
    const text = await res.text();
    return { status: res.status, text };
  } catch (e) {
    return { status: 0, text: "" };
  }
}

async function fetchBatch(requests, concurrency = 10, timeoutMs = 12000) {
  const results = new Array(requests.length);
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < requests.length) {
      const i = nextIdx++;
      const req = requests[i];
      results[i] = await safeFetch(req.url, {
        method: req.method || "GET",
        headers: req.headers || {},
        body: req.body
      }, timeoutMs);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, requests.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function loadPreviousNews() {
  try {
    if (fs.existsSync("prev_news.json")) {
      const raw = fs.readFileSync("prev_news.json", "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.items)) return parsed;
    }
  } catch (e) {}
  return null;
}

function hasEnoughChinese(title, body) {
  const t = (title || "").trim();
  const chineseCharsInTitle = (t.match(/[\u4e00-\u9fa5]/g) || []).length;
  if (chineseCharsInTitle < 3) return false;

  if (body && body.trim().length > 0) {
    const b = body.trim();
    const chineseCharsInBody = (b.match(/[\u4e00-\u9fa5]/g) || []).length;
    if (chineseCharsInBody < 6) return false;
    if (/^(?:\d+\s*\/\s*\d+\s+)?[A-Z\s,]{3,}\((?:AP|Reuters|AFP)\)/i.test(b)) return false;
  }
  return true;
}

function isSportsContent(title, body) {
  const t = (title || "").trim();
  const lead = (body || "").slice(0, 200).trim();
  const combined = t + " " + lead;

  const sportsEventRegex = /(葡超|美職|亞冠|荷甲|日職|韓職|沙特聯|港超|蘇超|土超|巴甲|阿甲|英超|西甲|意甲|德甲|法甲|歐聯|歐冠|歐霸|歐協聯|世界盃|亞洲盃|歐國盃|歐國聯|NBA|CBA|F1|MLB|NFL|WTA|ATP|網球|羽毛球|桌球|排球|手球|乒乓|劍擊|高爾夫|馬拉松|亞冠精英聯賽|足球聯賽|籃球聯賽|職棒|大滿貫|錦標賽|冠軍賽|公開賽|大師賽|大獎賽|巡迴賽|挑戰賽|世錦賽|亞錦賽|奧運|亞運|全運會|男單|女單|男雙|女雙|混雙|傳射建功|梅開二度|帽子戲法|七六人|76人|灰熊|火箭|湖人|勇士|塞爾提克|塞爾特人|公鹿|金塊|快艇|獨行俠|熱火|尼克|紐約人|公牛|雷霆|灰狼|木狼|騎士|溜馬|魔術|老鷹|馬刺|國王|鵜鶘|爵士|拓荒者|巫師|活塞|黃蜂|暴龍|速龍|籃網|詹皇|詹姆斯|杜蘭特|柯瑞|居里|大谷翔平)/i;
  if (sportsEventRegex.test(t)) return true;

  const matchScoreRegex = /\d{1,3}\s*(?:比|[:：])\s*\d{1,3}/;
  const matchActionRegex = /(主場|作客|小勝|大勝|險勝|反勝|擊敗|不敵|言和|迫和|連勝|連敗|榜首|龍頭|晉級|出線|出局|首圈|次圈|十六強|八強|四強|準決賽|決賽|決勝節|末節|先輸|先贏|直落|局數|戰績|籃板|助攻|全隊最高|球|聯賽|盃)/;
  if (matchScoreRegex.test(combined) && matchActionRegex.test(combined)) return true;

  if (/(首圈|次圈|八強|四強|準決賽|決賽)/.test(t) && /(出局|晉級|奪冠|衛冕|擊敗|不敵|負|勝)/.test(t)) {
    return true;
  }
  return false;
}

function isForeignSportsContent(title, link, body) {
  const t = (title || "").trim();
  const l = (link || "").trim();
  const lead = (body || "").slice(0, 240).trim();

  if (l && /(?:^|\/\/)sports?\.|\/(?:sport|sports|football|soccer|tennis|golf|cricket|nba|nfl|mlb|nhl|ncaa|formula-?1|motorsport|athletics|boxing|mma|ufc|baseball|basketball)(?:\/|$|\?)/i.test(l)) {
    return true;
  }

  const foreignSportsTitleRe = /\b(?:NBA|NFL|MLB|NHL|NCAA|MLS|FIFA|UEFA|EPL|Premier\s+League|Champions\s+League|Europa\s+League|La\s+Liga|Serie\s+A|Bundesliga|Ligue\s+1|FA\s+Cup|World\s+Cup|Euro\s+20\d\d|Copa\s+America|Nations\s+League|ATP|WTA|PGA|LPGA|UFC|WWE|Formula\s+1|Formula\s+One|F1|MotoGP|NASCAR|WNBA|NWSL|Ryder\s+Cup|Wimbledon|Roland\s+Garros|French\s+Open|US\s+Open|Australian\s+Open|Grand\s+Slam|Super\s+Bowl|World\s+Series|Stanley\s+Cup|March\s+Madness|Tour\s+de\s+France|Six\s+Nations|IPL|USMNT|USWNT|soccer|footballer|quarterback|touchdown|triple-double|double-double|box\s+score|playoffs|home\s+run|pitcher|goalkeeper|striker|midfielder|winger|hat-trick|hat\s+trick|penalty\s+shootout|free\s+kick|red\s+card|relegation|transfer\s+window|head\s+coach|soccer\s+coach|football\s+coach|basketball\s+coach|national\s+team\s+coach|men'?s\s+soccer|women'?s\s+soccer|college\s+sports|college\s+basketball|college\s+football|cricket|rugby|tennis\s+star|golfer|boxer|heavyweight|olympic\s+medal|gold\s+medalist|paralympic)\b/i;
  if (foreignSportsTitleRe.test(t)) return true;

  if (lead && /\b(?:Premier\s+League|Champions\s+League|FIFA\s+World\s+Cup|U\.S\.\s+Soccer\s+Federation|NBA|NFL|MLB|NHL|NCAA|Grand\s+Slam|Formula\s+One)\b/i.test(lead) &&
      /\b(?:coach|manager|striker|goalkeeper|quarterback|playoffs|tournament|championship|semifinal|quarterfinal|match|season|cup)\b/i.test(t + " " + lead)) {
    return true;
  }

  return false;
}

function isRoutineTrafficBulletin(title, body) {
  const t = (title || "").trim();
  const b = (body || "").trim();
  if (!t && !b) return false;
  // 保留嚴重車禍、突發事故及港鐵故障等真正新聞，切勿誤殺
  if (/(?:車禍|撞車|相撞|翻側|翻車|奪命|身亡|不治|昏迷|傷者|送院|起火|火警|爆水管|路陷|港鐵故障|全線停駛|列車服務受阻|山泥傾瀉|水浸)/.test(t)) {
    return false;
  }
  if (/^車多\s*[：:]/.test(t)) return true;
  if (/繁忙路段(?:\s*[\(（]\d{1,2}:\d{2}跟進[\)）])?/.test(t)) return true;
  if (/^交通消息\s*[：:].*(?:車多|擠塞|擠迫|恢復正常|行車緩慢)/.test(t)) return true;
  if (/以下路段的交通現已恢復正常/.test(t + " " + b)) return true;
  return false;
}

function isRetrospectiveTitle(title) {
  const t = (title || "").trim();
  if (!t) return false;
  if (/^(?:突發|【突發】|快訊|【快訊】)/.test(t)) return false;
  return /(?:\d+\s*年後|[一二兩三四五六七八九十百]\s*年後|數十年後|多年後|(?:大火|火災|火警|地震|海嘯|空難|事故|事件|慘劇|疫情|風災|車禍)\s*(?:\d+|[一二兩三四五六七八九十]+)\s*年|周年|週年|紀念日|家書|當年|昔日|歷史|回顧|專題|專訪|解密|揭密|機密檔案|檔案曝光|內情|紀錄片|舊案|懸案|沉冤|翻案)/.test(t);
}

function isAm730NonNews(title, link, body) {
  if (!link || !link.includes("am730.com.hk")) return false;
  let decodedLink = link;
  try { decodedLink = decodeURIComponent(link); } catch (e) {}
  if (/(\/tag\/|\/tags\/|\/topic\/|\/topics\/|\/category\/|\/author\/|\/authors\/|\/column\/|\/columns\/|\/columnist\/|\/columnists\/|\/special\/|\/search\/|\/專欄\/|\/作者\/)/i.test(decodedLink)) {
    return true;
  }
  const t = (title || "").trim();
  if (t.length <= 5) return true;
  const b = (body || "").trim();
  if (b) {
    if (/am730\s*專欄[^\n]{0,20}作者/i.test(b)) return true;
    if (/(?:專欄作者|節目主持)[\s\S]{0,80}網址\s*[：:]/i.test(b)) return true;
    if (/^[^\s:：]{2,10}\s*[:：]\s*[\u4e00-\u9fa5]{2,5}$/.test(t) && b.length < 220 && /(?:人稱|節目主持|專欄|網址\s*[：:])/.test(b)) {
      return true;
    }
  }
  return false;
}

function isTheCollectiveNonNews(link) {
  if (!link || !link.includes("thecollectivehk.com")) return false;
  let decodedLink = link;
  try { decodedLink = decodeURIComponent(link); } catch (e) {}
  return /(\/category\/|\/tag\/|\/tags\/|\/author\/|\/authors\/|\/page\/|\/search\/|\/about\/|\/support\/|\/分類\/|\/標籤\/|\/作者\/)/i.test(decodedLink);
}

function isMalformedHeadline(title) {
  const t = (title || "").trim();
  if (!t) return true;
  if (/\b202\d-\d{1,2}-\d{1,2}\s+\d{1,2}:\d{2}\s*(?:am|pm)\b/i.test(t)) return true;
  if (/^(?:聚焦一周|焦點|即時新聞|港聞|評論|特寫|專題)\s+202\d[-/]\d{1,2}[-/]\d{1,2}\b/.test(t)) return true;
  return false;
}

function extractRealHeadlineFromHtml(html) {
  if (!html) return "";
  const patterns = [
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i,
    /<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:title["']/i,
    /<h1[^>]*>([\s\S]*?)<\/h1>/i
  ];
  for (const reg of patterns) {
    const m = html.match(reg);
    if (m && m[1]) {
      const cand = cleanHeadline(stripHtmlTags(m[1]).trim());
      if (cand && cand.length >= 6 && !isMalformedHeadline(cand)) {
        return cand;
      }
    }
  }
  return "";
}

function markBreakingNewsItems(items, nowMs) {
  items.forEach(item => {
    item.isBreaking = false;
    if (!item.timestamp || (nowMs - item.timestamp) > BREAKING_WINDOW_MS) return;
    if (item.category === "娛樂" || item.category === "體育") return;
    if (isSportsContent(item.title, item.body)) return;

    const t = (item.title || "").trim();
    if (isRetrospectiveTitle(t)) {
      return;
    }
    if (/(參議員|眾議員|中期選舉|州長選舉|縣長|市長選舉|補選|民調|得票)/.test(t) && !/(遇刺|槍擊|爆炸|戒嚴|暴動)/.test(t)) {
      return;
    }

    const hasHighAlertKeyword = HIGH_ALERT_BREAKING_REGEX.test(t);
    const isMajorEmergencyCluster = (item.clusterCount || 1) >= 3 && /(大火|火警|爆炸|地震|海嘯|風球|黑雨|紅雨|槍擊|空難|墜機|恐襲|死傷|身亡|不治|斃命|塌樓|墮海|沉船|停課|全線停駛|戒嚴|空襲|導彈)/.test(t);

    if (hasHighAlertKeyword || isMajorEmergencyCluster) {
      item.isBreaking = true;
    }
  });
}

function isFinanceContent(title, body) {
  const t = (title || "").trim();
  const lead = (body || "").slice(0, 180).trim();
  const combined = t + " " + lead;

  const strongMarketTitleRe = /(【港股|【新股|【Now財經台】|Now財經台|港股|恒指|恒生指數|國指|科指|美股|道指|納指|標普|標指|日股|歐股|A股|股市|大市|新股|IPO|暗盤|招股|掛牌|超購|孖展|基石投資|上市|除牌|停牌|復牌|港交所|證監會|金管局|聯儲局|儲局|減息|加息|議息|息口|美債|債息|匯率|滙率|匯價|滙價|外匯|外滙|美匯|日圓|日元|人民幣|離岸價|金價|現貨金|期金|紐約期金|黃金走勢|金市|油價|期油|比特幣|Bitcoin|\bBTC\b|以太幣|以太坊|\bETH\b|加密貨幣|虛擬貨幣|穩定幣|樓市|樓價|新盤|二手樓|蝕讓|筍盤|價單|呎價|實呎|按揭|HIBOR|領展|商場|出租率|總市值|市值達|市值逾|市值破|市值重上|市值蒸發|市值縮水|市值飆|市值升|市值跌|公司市值|企業市值|股份市值|港股市值|美股市值|業績|盈喜|盈警|派息|股息|回購|配股|供股|Cap水|抽水|集資|折讓|股價|大行|目標價|通脹|CPI|GDP|PMI|非農|關稅|財赤|定存|存息|銀債|綠債|ETF|併購|融資|估值|[\(（]0\d{4}[\)）]|(?:一房|兩房|三房|四房|開放式|單位|洋房|豪宅|銀主盤|屋苑|私樓|居屋|第一城|太古城|美孚新邨|康怡|嘉湖|日出康城|黃埔花園|海怡半島).{0,12}(?:升值|貶值|轉手|獲利|成交|沽|易手|承接|呎價|賬面賺|帳面賺|賬面蝕|帳面蝕|蝕讓))/i;
  const nonFinanceNoiseRe = /(天氣報告|天晴乾燥|最高氣溫|最低氣溫|天文台|頭班車|延綫|道岔|棚網|棚架|火警|火災|起火|工廈|食環署|工會會務|婚姻矛盾|偷食|義工|共創明Teen|航天員|空間站|神舟|美軍|戰機|軍機|墜毀|墜機|機師|無人艇|無人機|航母|軍艦|軍事|海峽|受襲|九合一|縣市首長|市長寶座|選舉|連任|輪任總理|政局|黨魁|內閣|停火|恐襲|空襲|導彈|槍擊|謀殺|墮樓|燒炭|車禍|海關|販毒|藏毒|大麻|冰毒|可卡因|海洛英|氯胺酮|太空油|毒品|走私|私煙|冒牌|檢獲|拘捕|被捕|提堂|裁判法院|區域法院|高等法院|判囚|罪成|騙案|詐騙|洗黑錢|劫案|行劫|盜竊|爆竊|傷人|襲擊)/i;

  if (nonFinanceNoiseRe.test(t) && !/(港股|美股|恒指|新股|IPO|金價|油價|匯率|比特幣|減息|加息|關稅)/i.test(t)) {
    return false;
  }
  if (strongMarketTitleRe.test(t)) return true;
  if (!nonFinanceNoiseRe.test(combined) && /(【信報財經新聞】|【Now財經台】|Now財經台|港股|恒指|美股|道指|納指|新股|IPO|暗盤|聯儲局|減息|加息|金價|現貨金|期金|匯率|滙率|比特幣|加密貨幣|樓市|新盤|二手樓|實用面積|實用呎價|建築呎價|方呎|呎價|中原地產|美聯物業|利嘉閣|香港置業|持貨|獲承接|議價後以|轉手賬面|轉手帳面|按揭|業績|上市|配股|供股|抽水|Cap水|集資|折讓|收市價|開市報|高開|低開|高見|低見|股價|控股\s*[\(（]\d{4,5}[\)）]|[\(（]0\d{4}[\)）]|總市值|市值達|市值逾|市值破|市值重上|市值蒸發|市值縮水|公司市值|企業市值|股份市值)/i.test(lead)) {
    return true;
  }
  return false;
}

function smartCorrectCategory(defaultCat, title, body, xmlCategoryText, sourceName) {
  const t = (title || "").trim();
  const lead = (body || "").slice(0, 180).trim();
  const combined = t + " " + lead;
  const xmlCat = (xmlCategoryText || "").trim();
  const isTwSource = /(三立|壹蘋|壹電視|自由|中央社)/.test(sourceName || "");

  let cat = defaultCat;

  if (xmlCat) {
    if (/(體育|足球|籃球|運動)/.test(xmlCat)) cat = "體育";
    else if (/(娛樂|Showbiz|星蹤)/.test(xmlCat)) cat = "娛樂";
    else if (!isTwSource && /(財經|金融|股市|新股|地產|樓市)/.test(xmlCat)) cat = "財經";
    else if (/(國際|世界|環球)/.test(xmlCat)) cat = "國際";
    else if (/(中國|兩岸|台灣|澳門|大中華)/.test(xmlCat)) cat = "兩岸";
    else if (/(港聞|本地|社會|政情)/.test(xmlCat)) cat = "港聞";
  }

  if (isSportsContent(t, lead)) return "體育";
  if ((sourceName === "自由體育" || sourceName === "RTHK體育") && !/(謀殺|命案|屍體|墮樓|燒炭|車禍|火警|三級火|賣淫|掃黃|詐騙|騙案)/.test(combined)) {
    return "體育";
  }

  if (!isTwSource && cat !== "娛樂" && cat !== "體育") {
    if (isFinanceContent(t, lead)) return "財經";
    if (sourceName === "RTHK財經" && !/(天氣|火警|選舉|車禍|墮樓|謀殺)/.test(t)) return "財經";
    if (cat === "財經") cat = "港聞";
  }

  const hasMacauMention = /(澳門|司警|治安警|新口岸|路氹|氹仔|濠江|拱北|橫琴)/.test(combined);
  const hasHkMention = /(香港|本港|港人|港府|港隊|港股|恒指|留港|訪港|抵港|在港|本港身份證|香港身份證|醫院管理局|中環|金鐘|上環|西環|堅尼地城|灣仔|銅鑼灣|跑馬地|北角|鰂魚涌|太古|西灣河|筲箕灣|柴灣|南區|香港仔|黃竹坑|鴨脷洲|赤柱|旺角|油麻地|佐敦|尖沙咀|油尖旺|深水埗|長沙灣|荔枝角|美孚|石硤尾|紅磡|土瓜灣|何文田|九龍城|啟德|黃大仙|慈雲山|鑽石山|樂富|彩虹|觀塘|牛頭角|九龍灣|藍田|油塘|秀茂坪|將軍澳|西貢|沙田|大圍|火炭|馬鞍山|大埔|粉嶺|上水|北區|元朗|天水圍|屯門|荃灣|葵涌|葵青|葵芳|青衣|大窩口|東涌|離島|大嶼山|長洲|南丫島|九龍|新界|港島|港鐵|天文台|李家超|[\u4e00-\u9fa5]{2,4}邨)/.test(combined);
  const hasTwCnMention = hasMacauMention || /(台灣|台北|新北|台中|台南|高雄|桃園|澎湖|花蓮|新竹|基隆|賴清德|蔣萬安|民進黨|國民黨|民眾黨|立法院|陸委會|台海|兩岸|中國|中共|北京|上海|廣東|深圳|廣州|習近平|國台辦|中國外交部|台外交部|王毅|毛寧|林劍|解放軍|大陸|內地)/.test(combined);
  const strongIntlRegex = /(土耳其|埃爾多安|伊斯坦堡|伊茲密爾|安卡拉|俄烏戰爭|烏克蘭|俄羅斯|莫斯科|普京|澤連斯基|梅拉尼婭|特朗普|川普|拜登|魯比奧|馬斯克|白宮|五角大樓|美國|密西西比|華盛頓|紐約|加州|佛羅里達|英國|倫敦|施紀賢|法國|巴黎|馬克龍|德國|柏林|法蘭克福|西班牙|馬德里|意大利|羅馬|梵蒂岡|教宗|瑞士|日內瓦|荷蘭|比利時|布魯塞爾|奧地利|維也納|希臘|葡萄牙|捷克|匈牙利|丹麥|愛爾蘭|芬蘭|挪威|瑞典|波蘭|歐洲|歐盟|北約|東盟|菲律賓|馬尼拉|宿霧|印尼|雅加達|馬來西亞|吉隆坡|新加坡|泰國|曼谷|越南|河內|緬甸|柬埔寨|老撾|日本|東京|大阪|北海道|石破茂|高市早苗|南韓|韓國|首爾|仁川|釜山|梨泰院|李在明|尹錫悅|北韓|平壤|金正恩|以色列|內塔尼亞胡|加沙|巴勒斯坦|哈馬斯|伊朗|德黑蘭|哈梅內伊|伊拉克|敘利亞|黎巴嫩|約旦|也門|沙特|沙地|阿聯酋|杜拜|阿布扎比|卡塔爾|阿富汗|巴基斯坦|孟加拉|尼泊爾|斯里蘭卡|印度|新德里|莫迪|中東|埃及|開羅|南非|摩洛哥|肯雅|澳洲|悉尼|墨爾本|紐西蘭|新西蘭|加拿大|溫哥華|多倫多|巴西|阿根廷|墨西哥|智利|秘魯|哥倫比亞|委內瑞拉|古巴|巴拿馬|聯合國|世衛|七國集團|二十國集團|國際油價)/;

  // 忽略「XX裔／XX籍」族裔國籍描述，避免本地南亞裔或外籍人士新聞誤入國際
  const intlCheckText = combined.replace(/(?:土耳其|烏克蘭|俄羅斯|美國|英國|法國|德國|西班牙|意大利|瑞士|荷蘭|比利時|奧地利|希臘|葡萄牙|捷克|匈牙利|丹麥|愛爾蘭|芬蘭|挪威|瑞典|波蘭|菲律賓|印尼|馬來西亞|新加坡|泰國|越南|緬甸|柬埔寨|老撾|日本|南韓|韓國|北韓|以色列|巴勒斯坦|伊朗|伊拉克|敘利亞|黎巴嫩|約旦|也門|沙特|沙地|阿聯酋|卡塔爾|阿富汗|巴基斯坦|孟加拉|尼泊爾|斯里蘭卡|印度|埃及|南非|摩洛哥|肯雅|澳洲|紐西蘭|新西蘭|加拿大|巴西|阿根廷|墨西哥|智利|秘魯|哥倫比亞|委內瑞拉|古巴|巴拿馬)(?:裔|籍)/g, "");
  const hasIntlMention = strongIntlRegex.test(intlCheckText);

  if (hasMacauMention && !hasHkMention) return "兩岸";

  if (cat === "體育") {
    const crimeOrSocietyNoise = /(流鶯|春宵|肉金|賣淫|掃黃|誣衊|誣告|偷錢|盜竊|行劫|搶劫|騙案|詐騙|謀殺|命案|屍體|墮樓|燒炭|車禍|火警|三級火|司警|治安警|檢察院|廉署|賄選|交保)/.test(combined);
    const anySportsKeyword = /(球|賽|隊|運動|奧運|亞運|全運|田徑|游泳|劍擊|張家朗|何詩蓓|體壇|馬拉松|F1|賽車|車手|拳擊|體操|金牌|銀牌|銅牌|獎牌|主場|作客|晉級|出局|奪冠|連勝|連敗|教練|球員|球星|職棒|大聯盟|MLB|NBA|英超|西甲|意甲|德甲|法甲|葡超|美職|亞冠|歐冠|歐聯|歐霸|世界盃|亞洲盃|阿甲|單車|滑浪|武術|柔道|跆拳道|高爾夫|男單|女單|男雙|女雙|混雙)/i.test(combined);

    if (crimeOrSocietyNoise || !anySportsKeyword) {
      if (hasTwCnMention && !hasHkMention) return "兩岸";
      if (hasIntlMention && !hasHkMention) return "國際";
      return "港聞";
    }
  }

  // 排除外國執法／政府機構前綴（例如「英國反恐警務處」、「美國海關」），避免誤套港聞強制規則
  const hkAgencyCheckText = combined.replace(/(?:英國|美國|法國|德國|日本|南韓|韓國|俄羅斯|澳洲|加拿大|新加坡|馬來西亞|泰國|印度|以色列|伊朗|中國|內地|大陸|台灣|澳門|歐盟|聯邦)[\u4e00-\u9fa5]{0,4}(?:警務處|海關|入境處|政府總部|環保署)/g, "");
  const strongHkRegex = /(特首|李家超|陳國基|陳茂波|林定國|何永賢|政府總部|立法會|區議會|警務處|東九龍|西九龍|港鐵|天文台|醫管局|醫院管理局|廉政公署|海關|入境處|環保署|房委會|公屋|居屋|紅隧|東隧|西隧|八號風球|黑雨|本港身份證|香港身份證)/;
  if (strongHkRegex.test(hkAgencyCheckText)) return "港聞";

  if (cat === "港聞" && !hasHkMention) {
    if (hasIntlMention && !hasTwCnMention) return "國際";
    if (hasTwCnMention && !hasIntlMention) return "兩岸";
    if (hasIntlMention) return "國際";
  }

  if (cat === "國際" && hasHkMention && !hasIntlMention && !/(BBC|Reuters|路透社|AP|美聯社|Now 國際|自由國際|中央社國際|RTHK國際)/.test(sourceName || "")) {
    return "港聞";
  }

  if (cat === "兩岸" && !hasTwCnMention && !hasHkMention) {
    if (hasIntlMention) return "國際";
  }

  return cat;
}

function normalizeDisplaySourceName(sourceName, finalCategory) {
  if (!sourceName) return "";
  if ((sourceName === "體壇及港隊" || sourceName === "足球焦點" || sourceName === "NBA 戰報") && finalCategory !== "體育") {
    return "香港01";
  }
  if ((sourceName === "韓星 K-Pop" || sourceName === "香港01娛樂") && finalCategory !== "娛樂") {
    return "香港01";
  }
  if (sourceName === "Now 國際" && finalCategory !== "國際") {
    return "Now 新聞";
  }
  if (sourceName === "Now 財經" && finalCategory !== "財經") {
    return "Now 新聞";
  }
  if ((sourceName === "有線國際" && finalCategory !== "國際") || (sourceName === "有線兩岸" && finalCategory !== "兩岸") || (sourceName === "有線財經" && finalCategory !== "財經")) {
    return "有線新聞";
  }
  if (sourceName === "香港01財經" && finalCategory !== "財經") {
    return "香港01";
  }
  if (sourceName === "RTHK財經" && finalCategory !== "財經") {
    return "RTHK本地";
  }
  return sourceName;
}

function getNewsSourcesConfig() {
  return [
    // 🇭🇰 港聞
    { category: "港聞", sourceName: "有線新聞", statGroup: "有線新聞", url: "https://www.i-cable.com/feed/", maxCount: 18, priority: 12 },
    { category: "港聞", sourceName: "Now 新聞", statGroup: "Now 新聞", url: "https://www.bing.com/news/search?q=site:news.now.com+%E9%A6%99%E6%B8%AF&setmkt=zh-HK&format=rss", maxCount: 10, priority: 12 },
    { category: "港聞", sourceName: "Now 新聞", statGroup: "Now 新聞", url: "https://news.google.com/rss/search?q=site:news.now.com+%E6%B8%AF%E8%81%9E+when:1d&hl=zh-HK&gl=HK&ceid=HK:zh-Hant", maxCount: 6, priority: 11 },
    { category: "港聞", sourceName: "香港01", statGroup: "香港01", url: "https://www.bing.com/news/search?q=site:hk01.com+(%E6%B8%AF%E8%81%9E+OR+%E7%AA%81%E7%99%BC+OR+%E7%A4%BE%E6%9C%83%E6%96%B0%E8%81%9E+OR+%E6%94%BF%E6%83%85)&setmkt=zh-HK&format=rss", maxCount: 12, priority: 12 },
    { category: "港聞", sourceName: "集誌社", statGroup: "集誌社", url: "https://thecollectivehk.com/feed/", maxCount: 6, priority: 11 },
    { category: "港聞", sourceName: "集誌社", statGroup: "集誌社", url: "https://www.bing.com/news/search?q=site:thecollectivehk.com&setmkt=zh-HK&format=rss", maxCount: 6, priority: 11 },
    { category: "港聞", sourceName: "集誌社", statGroup: "集誌社", url: "https://news.google.com/rss/search?q=site:thecollectivehk.com+when:2d&hl=zh-HK&gl=HK&ceid=HK:zh-Hant", maxCount: 6, priority: 11 },
    { category: "港聞", sourceName: "獨立媒體", statGroup: "獨立媒體", url: "https://www.inmediahk.net/rss.xml", maxCount: 6, priority: 11 },
    { category: "港聞", sourceName: "獨立媒體", statGroup: "獨立媒體", url: "https://www.bing.com/news/search?q=site:inmediahk.net&setmkt=zh-HK&format=rss", maxCount: 6, priority: 11 },
    { category: "港聞", sourceName: "獨立媒體", statGroup: "獨立媒體", url: "https://news.google.com/rss/search?q=site:inmediahk.net+when:2d&hl=zh-HK&gl=HK&ceid=HK:zh-Hant", maxCount: 6, priority: 11 },
    { category: "港聞", sourceName: "商業電台", statGroup: "商業電台", url: "https://news.google.com/rss/search?q=site:881903.com/news+when:2d&hl=zh-HK&gl=HK&ceid=HK:zh-Hant", maxCount: 6, priority: 11 },
    { category: "港聞", sourceName: "商業電台", statGroup: "商業電台", url: "https://www.bing.com/news/search?q=site:881903.com+%E6%B8%AF%E8%81%9E&setmkt=zh-HK&format=rss", maxCount: 6, priority: 10 },
    { category: "港聞", sourceName: "商業電台", statGroup: "商業電台", url: "https://news.google.com/rss/search?q=site:hk.news.yahoo.com+%E5%95%86%E6%A5%AD%E9%9B%BB%E5%8F%B0+when:2d&hl=zh-HK&gl=HK&ceid=HK:zh-Hant", maxCount: 6, priority: 10 },
    { category: "港聞", sourceName: "商業電台", statGroup: "商業電台", url: "https://www.bing.com/news/search?q=site:hk.news.yahoo.com+%E5%95%86%E5%8F%B0%E6%96%B0%E8%81%9E+%E9%A6%99%E6%B8%AF&setmkt=zh-HK&format=rss", maxCount: 6, priority: 10 },
    { category: "港聞", sourceName: "am730", statGroup: "am730", url: "https://www.bing.com/news/search?q=site:am730.com.hk+%E6%9C%AC%E5%9C%B0&setmkt=zh-HK&format=rss", maxCount: 6, priority: 9 },
    { category: "港聞", sourceName: "am730", statGroup: "am730", url: "https://news.google.com/rss/search?q=site:am730.com.hk+%E6%B8%AF%E8%81%9E+when:1d&hl=zh-HK&gl=HK&ceid=HK:zh-Hant", maxCount: 5, priority: 9 },
    { category: "港聞", sourceName: "RTHK本地", statGroup: "香港電台", url: "https://rthk.hk/rthk/news/rss/c_expressnews_clocal.xml", maxCount: 7, priority: 8 },

    // 🌍 國際
    { category: "國際", sourceName: "BBC News", statGroup: "BBC News", url: "https://feeds.bbci.co.uk/news/world/rss.xml", maxCount: 10, priority: 13, needTranslate: true },
    { category: "國際", sourceName: "Reuters 路透社", statGroup: "路透社 Reuters", url: "https://news.google.com/rss/search?q=site:aol.com+Reuters+world+when:2d&hl=en-US&gl=US&ceid=US:en", maxCount: 8, priority: 13, needTranslate: true },
    { category: "國際", sourceName: "Reuters 路透社", statGroup: "路透社 Reuters", url: "https://www.bing.com/news/search?q=site:aol.com+Reuters+world&setmkt=en-US&format=rss", maxCount: 7, priority: 13, needTranslate: true },
    { category: "國際", sourceName: "Reuters 路透社", statGroup: "路透社 Reuters", url: "https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6311", maxCount: 12, priority: 12, needTranslate: true },
    { category: "國際", sourceName: "Reuters 路透社", statGroup: "路透社 Reuters", url: "https://news.google.com/rss/search?q=site:news.yahoo.com+Reuters+world+when:2d&hl=en-US&gl=US&ceid=US:en", maxCount: 5, priority: 11, needTranslate: true },
    { category: "國際", sourceName: "Reuters 路透社", statGroup: "路透社 Reuters", url: "https://www.bing.com/news/search?q=site:yahoo.com+Reuters+world&setmkt=en-US&format=rss", maxCount: 4, priority: 11, needTranslate: true },
    { category: "國際", sourceName: "AP 美聯社", statGroup: "美聯社 AP News", url: "https://news.google.com/rss/search?q=site:aol.com+%22Associated+Press%22+world+when:2d&hl=en-US&gl=US&ceid=US:en", maxCount: 6, priority: 13, needTranslate: true },
    { category: "國際", sourceName: "AP 美聯社", statGroup: "美聯社 AP News", url: "https://www.bing.com/news/search?q=site:aol.com+%22Associated+Press%22+world&setmkt=en-US&format=rss", maxCount: 6, priority: 13, needTranslate: true },
    { category: "國際", sourceName: "Now 國際", statGroup: "Now 新聞", url: "https://www.bing.com/news/search?q=site:news.now.com+%E5%9C%8B%E9%9A%9B&setmkt=zh-HK&format=rss", maxCount: 6, priority: 10 },
    { category: "國際", sourceName: "自由國際", statGroup: "自由時報", url: "https://news.ltn.com.tw/rss/world.xml", maxCount: 5, priority: 8 },
    { category: "國際", sourceName: "中央社國際", statGroup: "中央社 CNA", url: "https://feeds.feedburner.com/rsscna/intworld", maxCount: 2, priority: 6 },
    { category: "國際", sourceName: "RTHK國際", statGroup: "香港電台", url: "https://rthk.hk/rthk/news/rss/c_expressnews_cinternational.xml", maxCount: 3, priority: 5 },

    // 🇨🇳🇹🇼 兩岸
    { category: "兩岸", sourceName: "三立新聞網", statGroup: "三立新聞網", url: "https://news.google.com/rss/search?q=site:tw.news.yahoo.com+%E4%B8%89%E7%AB%8B%E6%96%B0%E8%81%9E%E7%B6%B2+when:1d&hl=zh-TW&gl=TW&ceid=TW:zh-Hant", maxCount: 5, priority: 13 },
    { category: "兩岸", sourceName: "三立新聞網", statGroup: "三立新聞網", url: "https://www.bing.com/news/search?q=site:setn.com+%E6%94%BF%E6%B2%BB&setmkt=zh-TW&format=rss", maxCount: 5, priority: 13 },
    { category: "兩岸", sourceName: "壹蘋新聞網", statGroup: "壹蘋新聞網", url: "https://www.bing.com/news/search?q=site:nextapple.com+%E6%94%BF%E6%B2%BB&setmkt=zh-TW&format=rss", maxCount: 5, priority: 13 },
    { category: "兩岸", sourceName: "壹蘋新聞網", statGroup: "壹蘋新聞網", url: "https://news.google.com/rss/search?q=site:tw.nextapple.com+(%E6%94%BF%E6%B2%BB+OR+%E5%85%A9%E5%B2%B8)+when:1d&hl=zh-TW&gl=TW&ceid=TW:zh-Hant", maxCount: 4, priority: 13 },
    { category: "兩岸", sourceName: "壹電視", statGroup: "壹電視", url: "https://www.bing.com/news/search?q=site:nexttv.com.tw&setmkt=zh-TW&format=rss", maxCount: 5, priority: 12 },
    { category: "兩岸", sourceName: "自由時報", statGroup: "自由時報", url: "https://news.ltn.com.tw/rss/politics.xml", maxCount: 5, priority: 12 },
    { category: "兩岸", sourceName: "中央社 CNA", statGroup: "中央社 CNA", url: "https://feeds.feedburner.com/rsscna/china", maxCount: 2, priority: 5 },
    { category: "兩岸", sourceName: "RTHK兩岸", statGroup: "香港電台", url: "https://rthk.hk/rthk/news/rss/c_expressnews_greaterchina.xml", maxCount: 3, priority: 4 },

    // 🎬 娛樂
    { category: "娛樂", sourceName: "韓星 K-Pop", statGroup: "香港01", url: "https://www.bing.com/news/search?q=(K-Pop+OR+NewJeans+OR+BLACKPINK+OR+BTS+OR+%E9%9F%93%E6%98%9F+OR+%E9%9F%93%E5%8A%87)+site:hk01.com&setmkt=zh-HK&format=rss", maxCount: 6, priority: 11 },
    { category: "娛樂", sourceName: "香港01娛樂", statGroup: "香港01", url: "https://www.bing.com/news/search?q=site:hk01.com+%E5%8D%B3%E6%99%82%E5%A8%9B%E6%A8%82&setmkt=zh-HK&format=rss", maxCount: 7, priority: 11 },
    { category: "娛樂", sourceName: "壹蘋娛樂", statGroup: "壹蘋新聞網", url: "https://news.google.com/rss/search?q=site:tw.nextapple.com+%E5%A8%9B%E6%A8%82+when:1d&hl=zh-TW&gl=TW&ceid=TW:zh-Hant", maxCount: 6, priority: 10 },
    { category: "娛樂", sourceName: "自由娛樂", statGroup: "自由時報", url: "https://news.ltn.com.tw/rss/entertainment.xml", maxCount: 6, priority: 10 },

    // ⚽ 體育
    { category: "體育", sourceName: "足球焦點", statGroup: "香港01", url: "https://www.bing.com/news/search?q=(%E8%8B%B1%E8%B6%85+OR+%E8%A5%BF%E7%94%B2+OR+%E6%AD%90%E5%86%A0+OR+%E4%B8%96%E7%95%8C%E7%9B%83)+site:hk01.com&setmkt=zh-HK&format=rss", maxCount: 6, priority: 12 },
    { category: "體育", sourceName: "NBA 戰報", statGroup: "香港01", url: "https://www.bing.com/news/search?q=NBA+site:hk01.com&setmkt=zh-HK&format=rss", maxCount: 6, priority: 12 },
    { category: "體育", sourceName: "體壇及港隊", statGroup: "香港01", url: "https://www.bing.com/news/search?q=(%E6%B8%AF%E9%9A%8A+OR+%E5%BC%B5%E5%AE%B6%E6%9C%97+OR+%E4%BD%95%E8%A9%A9%E8%93%93+OR+%E7%B6%B2%E7%90%83+OR+F1+OR+%E7%BE%BD%E6%AF%9B%E7%90%83+OR+%E6%A1%8C%E7%90%83)+site:hk01.com&setmkt=zh-HK&format=rss", maxCount: 6, priority: 11 },
    { category: "體育", sourceName: "自由體育", statGroup: "自由時報", url: "https://news.ltn.com.tw/rss/sports.xml", maxCount: 5, priority: 9 },
    { category: "體育", sourceName: "RTHK體育", statGroup: "香港電台", url: "https://rthk.hk/rthk/news/rss/c_expressnews_csport.xml", maxCount: 4, priority: 6 },

    // 📈 財經（本地財經頻道 ＋ 信報財經新聞專線）
    { category: "財經", sourceName: "信報財經新聞", statGroup: "信報財經新聞", url: "https://news.google.com/rss/search?q=site:hkej.com/instantnews+(港股+OR+恒指+OR+新股+OR+IPO+OR+暗盤+OR+美股+OR+金價+OR+匯率+OR+比特幣)+when:1d&hl=zh-HK&gl=HK&ceid=HK:zh-Hant", maxCount: 8, priority: 13 },
    { category: "財經", sourceName: "信報財經新聞", statGroup: "信報財經新聞", url: "https://www.bing.com/news/search?q=site:hkej.com/instantnews+(港股+OR+美股+OR+新股+OR+IPO+OR+金價+OR+匯率+OR+恒指+OR+聯儲局)&setmkt=zh-HK&format=rss", maxCount: 6, priority: 12 },
    { category: "財經", sourceName: "Now 財經", statGroup: "Now 新聞", url: "https://www.bing.com/news/search?q=site:finance.now.com+(港股+OR+美股+OR+新股+OR+IPO+OR+金價+OR+匯率+OR+恒指)&setmkt=zh-HK&format=rss", maxCount: 8, priority: 12 },
    { category: "財經", sourceName: "Now 財經", statGroup: "Now 新聞", url: "https://news.google.com/rss/search?q=site:finance.now.com+when:1d&hl=zh-HK&gl=HK&ceid=HK:zh-Hant", maxCount: 6, priority: 11 },
    { category: "財經", sourceName: "有線財經", statGroup: "有線新聞", url: "https://www.bing.com/news/search?q=site:i-cable.com+(港股+OR+美股+OR+新股+OR+IPO+OR+金價+OR+匯率+OR+恒指)&setmkt=zh-HK&format=rss", maxCount: 6, priority: 11 },
    { category: "財經", sourceName: "香港01財經", statGroup: "香港01", url: "https://www.bing.com/news/search?q=site:hk01.com+(港股+OR+美股+OR+IPO+OR+新股+OR+金價+OR+匯率+OR+比特幣)&setmkt=zh-HK&format=rss", maxCount: 8, priority: 11 },
    { category: "財經", sourceName: "RTHK財經", statGroup: "香港電台", url: "https://rthk.hk/rthk/news/rss/c_expressnews_cfinance.xml", maxCount: 8, priority: 10 }
  ];
}

function ensureSafeUrl(url) {
  if (!url) return "";
  let clean = url.trim().replace(/\s+/g, "%20");
  try {
    if (/[^\x00-\x7F]/.test(clean)) clean = encodeURI(clean);
  } catch (e) {}
  return clean;
}

function needsDeepContentFetch(body) {
  if (!body) return true;
  const t = body.trim();
  if (t.length < 360) return true;
  if (/(\.{2,}|…)\s*$/.test(t)) return true;
  if (!/[。！？!?”"」』）)】\]\.]$/.test(t)) return true;
  return false;
}

function cleanTruncatedTail(text) {
  if (!text) return "";
  let t = text.trim();

  const paras = t.split(/\n\n+/);
  if (paras.length >= 2) {
    const lastP = paras[paras.length - 1].trim();
    if (/(\.{2,}|…)\s*$/.test(lastP) && lastP.length < 32) {
      paras.pop();
      t = paras.join("\n\n").trim();
    }
  }

  if (/(\.{2,}|…)\s*$/.test(t)) {
    const withoutDots = t.replace(/\s*(\.{2,}|…)\s*$/, "");
    const lastFullStop = Math.max(
      withoutDots.lastIndexOf("。"),
      withoutDots.lastIndexOf("！"),
      withoutDots.lastIndexOf("？"),
      withoutDots.lastIndexOf("」"),
      withoutDots.lastIndexOf("』")
    );
    const lastComma = Math.max(
      withoutDots.lastIndexOf("，"),
      withoutDots.lastIndexOf("、"),
      withoutDots.lastIndexOf("；")
    );

    if (lastFullStop !== -1 && lastFullStop >= withoutDots.length - 50) {
      t = withoutDots.substring(0, lastFullStop + 1);
    } else if (lastComma !== -1 && lastComma > 25) {
      t = withoutDots.substring(0, lastComma) + "。";
    } else {
      t = withoutDots + "。";
    }
  }

  const updatedParas = t.split(/\n\n+/);
  if (updatedParas.length > 0) {
    let lastPara = updatedParas[updatedParas.length - 1].trim();
    const hasTerminalPunct = /[。！？!?”"」』）)】\]\.]$/.test(lastPara);
    const hasUnclosedQuote = (lastPara.lastIndexOf("「") > lastPara.lastIndexOf("」")) ||
                             (lastPara.lastIndexOf("『") > lastPara.lastIndexOf("』"));

    if ((!hasTerminalPunct || hasUnclosedQuote) && lastPara.length >= 22 && !/^•\s/.test(lastPara)) {
      const lastStop = Math.max(lastPara.lastIndexOf("。"), lastPara.lastIndexOf("！"), lastPara.lastIndexOf("？"));
      const lastComma = Math.max(lastPara.lastIndexOf("，"), lastPara.lastIndexOf("；"));

      if (lastStop >= 35) {
        lastPara = lastPara.substring(0, lastStop + 1);
        updatedParas[updatedParas.length - 1] = lastPara;
        t = updatedParas.join("\n\n").trim();
      } else if (lastComma >= 18 && (lastPara.length - lastComma) <= 32) {
        const candidate = lastPara.substring(0, lastComma);
        if (candidate.lastIndexOf("「") > candidate.lastIndexOf("」") && lastStop >= 10) {
          lastPara = lastPara.substring(0, lastStop + 1);
        } else {
          lastPara = candidate + "。";
        }
        updatedParas[updatedParas.length - 1] = lastPara;
        t = updatedParas.join("\n\n").trim();
      } else if (updatedParas.length >= 2 && lastStop === -1 && lastPara.length < 45) {
        updatedParas.pop();
        t = updatedParas.join("\n\n").trim();
      }
    }
  }
  return t.trim();
}

function extractRealPublishTimestamp(html, nowMs) {
  if (!html) return null;
  const patterns = [
    /<meta[^>]+(?:property|name|itemprop)=["'](?:article:published_time|pubdate|publishdate|datePublished|og:pubdate)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name|itemprop)=["'](?:article:published_time|pubdate|publishdate|datePublished|og:pubdate)["']/i,
    /"datePublished"\s*:\s*"([^"]+)"/i,
    /"pubDate"\s*:\s*"([^"]+)"/i,
    /<time[^>]+datetime=["']([^"']+)["']/i
  ];
  for (const reg of patterns) {
    const m = html.match(reg);
    if (m && m[1]) {
      const parsed = Date.parse(m[1].trim());
      if (!isNaN(parsed) && parsed > 1700000000000 && parsed <= (nowMs + 600000)) {
        return parsed;
      }
    }
  }
  return null;
}

function deduplicateAcrossMedia(items) {
  const accepted = [];
  const mediaAcceptedCount = {};

  for (const item of items) {
    const groupKey = item.statGroup || item.sourceName;
    const currentMediaCount = mediaAcceptedCount[groupKey] || 0;
    const allowLenientGuarantee = currentMediaCount < 2;

    item.clusterCount = 1;
    item.clusterGroups = [groupKey];

    const dupIdx = findCrossMediaDuplicate(item, accepted, allowLenientGuarantee);
    if (dupIdx === -1) {
      accepted.push(item);
      mediaAcceptedCount[groupKey] = currentMediaCount + 1;
    } else {
      const existing = accepted[dupIdx];
      if (existing.clusterGroups && !existing.clusterGroups.includes(groupKey)) {
        existing.clusterGroups.push(groupKey);
        existing.clusterCount = existing.clusterGroups.length;
      }
      if (!item.isDefaultOneAm && existing.isDefaultOneAm) {
        existing.timestamp = item.timestamp;
        existing.timeStr = item.timeStr;
        existing.isDefaultOneAm = false;
      }
      if (needsDeepContentFetch(existing.body) &&
          item.body && item.body.length > (existing.body || "").length &&
          !isSystemErrorNoise(item.body)) {
        existing.body = item.body;
      }
    }
  }
  return accepted;
}

function findCrossMediaDuplicate(candidate, existingList, onlyExactMatch) {
  const normCand = normalizeTitleKey(candidate.title);
  const isCandChinese = /[\u4e00-\u9fa5]{3,}/.test(candidate.title || "");
  const candBigrams = isCandChinese ? extractTitleBigrams(candidate.title) : [];
  const candWords = !isCandChinese ? extractEnglishWords(candidate.title) : [];

  for (let i = 0; i < existingList.length; i++) {
    const ex = existingList[i];
    if (normalizeTitleKey(ex.title) === normCand) return i;

    const isExChinese = /[\u4e00-\u9fa5]{3,}/.test(ex.title || "");
    if (isCandChinese !== isExChinese) continue;

    if (ex.category === candidate.category || (ex.category !== "娛樂" && ex.category !== "體育")) {
      if (isCandChinese) {
        const exBigrams = extractTitleBigrams(ex.title);
        if (candBigrams.length < 3 || exBigrams.length < 3) continue;

        let shared = 0;
        for (const bg of candBigrams) {
          if (exBigrams.includes(bg)) shared++;
        }
        const diceScore = (2 * shared) / (candBigrams.length + exBigrams.length);
        if (shared >= 6 || (shared >= 4 && diceScore >= 0.40)) {
          if (onlyExactMatch && ex.statGroup !== candidate.statGroup) {
            if (ex.clusterGroups && !ex.clusterGroups.includes(candidate.statGroup)) {
              ex.clusterGroups.push(candidate.statGroup);
              ex.clusterCount = ex.clusterGroups.length;
            }
            continue;
          }
          return i;
        }
      } else {
        const exWords = extractEnglishWords(ex.title);
        if (candWords.length < 3 || exWords.length < 3) continue;

        let sharedW = 0;
        for (const w of candWords) {
          if (exWords.includes(w)) sharedW++;
        }
        const wordDice = (2 * sharedW) / (candWords.length + exWords.length);
        if (sharedW >= 4 && wordDice >= 0.45) {
          if (onlyExactMatch && ex.statGroup !== candidate.statGroup) continue;
          return i;
        }
      }
    }
  }
  return -1;
}

function extractTitleBigrams(title) {
  if (!title) return [];
  const cleaned = title
    .replace(/^(有片|多圖|直擊|突發|快訊|最新|不斷更新|獨家|專訪)\s*[|｜:：\-—]?\s*/g, "")
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, "")
    .toLowerCase();
  const bigrams = [];
  for (let i = 0; i < cleaned.length - 1; i++) {
    const bg = cleaned.slice(i, i + 2);
    if (!bigrams.includes(bg)) bigrams.push(bg);
  }
  return bigrams;
}

function extractEnglishWords(title) {
  if (!title) return [];
  const stopWords = ["with", "from", "that", "this", "have", "more", "after", "over", "into", "says", "said", "amid", "what", "when", "where", "news", "world", "reuters", "bbc", "associated", "press", "aol", "cna"];
  const rawWords = title.toLowerCase().match(/[a-z0-9]{4,}/g) || [];
  const words = [];
  for (const w of rawWords) {
    if (!stopWords.includes(w) && !words.includes(w)) words.push(w);
  }
  return words;
}

function parseRssXml(xmlText, srcConfig, nowMs) {
  const results = [];
  if (!xmlText) return results;

  const items = xmlText.match(/<item[\s\S]*?<\/item>/gi) || [];
  for (const rawItem of items) {
    let title = extractXmlTag(rawItem, "title");
    let link = extractXmlTag(rawItem, "link");
    const pubDateStr = extractXmlTag(rawItem, "pubDate") || extractXmlTag(rawItem, "dc:date");
    const contentEncoded = extractXmlTag(rawItem, "content:encoded");
    const description = extractXmlTag(rawItem, "description");
    const xmlCategory = extractAllXmlTags(rawItem, "category");

    if (!title || !link) continue;

    link = ensureSafeUrl(unwrapRedirectUrl(link));
    title = cleanHeadline(title);
    if (!title || isVideoProgramTitle(title) || isRoutineTrafficBulletin(title, description) || isClickbaitListicle(title, description) || isPromoOrBilingualNoise(title, link, description)) continue;
    if (!srcConfig.needTranslate && !hasEnoughChinese(title, "")) continue;
    if (srcConfig.needTranslate && isForeignSportsContent(title, link, description)) continue;
    if (link.includes("881903.com") && /(\/program\/|\/my903\/|\/column\/|\/live\/|\/song\/|\/video\/|\/multimedia\/|\/entertainment\/|\/podcast\/|\/highlight\/|\/gallery\/)/i.test(link)) continue;
    if (isAm730NonNews(title, link, description)) continue;
    if (isTheCollectiveNonNews(link)) continue;
    if (link.includes("hkej.com") && /\/dailynews\//i.test(link)) continue;
    if (/(Media\s*OutReach|PR\s*Newswire|Business\s*Wire|GlobeNewswire|ACCESSWIRE|ACN\s*Newswire|美通社)/i.test(rawItem)) continue;
    if ((srcConfig.statGroup === "路透社 Reuters" || srcConfig.statGroup === "美聯社 AP News") && /(BuzzFeed|Bored\s*Panda|YourTango|Delish|Tasting\s*Table|Parade|Page\s*Six|Best\s*Life|HuffPost|Daily\s*Mail|Eat\s*This)/i.test(rawItem)) continue;
    if (srcConfig.statGroup === "路透社 Reuters" && link.includes("channelnewsasia.com") && /(\/lifestyle\/|\/commentary\/|\/cna-insider\/|\/singapore\/|\/sport\/|\/today\/)/i.test(link)) continue;
    if (srcConfig.statGroup === "美聯社 AP News" && /\b(?:top\s+photos\s+of\s+the\s+(?:day|week)|photos\s+of\s+the\s+(?:day|week)|in\s+photos|photo\s+gallery|AP\s+photojournalists)\b/i.test(title)) continue;
    const rssReutersHint = srcConfig.statGroup === "路透社 Reuters" && /\bReuters\b/i.test(rawItem);
    if (srcConfig.statGroup === "商業電台" && link.includes("yahoo.com") && /(unwire|New\s*MobileLife|ezone|PCM|TechRitual|流動日報|Media\s*OutReach|PR\s*Newswire|Business\s*Wire|GlobeNewswire|星島|香港01|東網|東方日報|明報|信報|經濟日報|am730|Now\s*新聞|有線新聞)/i.test(rawItem)) continue;
    const rssCrhkHint = srcConfig.statGroup === "商業電台" && /(商業電台|商台新聞|Commercial\s*Radio|881903)/i.test(rawItem);

    const urlDateMatch = link.match(/\/(202\d)(\d{2})(\d{2})\//);
    if (urlDateMatch) {
      const urlDateMs = Date.parse(`${urlDateMatch[1]}-${urlDateMatch[2]}-${urlDateMatch[3]}T23:59:59+08:00`);
      if (!isNaN(urlDateMs) && (nowMs - urlDateMs) > MAX_NEWS_AGE_MS) continue;
    }

    const isGoogleNewsRss = link.includes("news.google.com");
    let formattedBody = "";
    if (!isGoogleNewsRss) {
      const rawBody = (contentEncoded && contentEncoded.length > description.length) ? contentEncoded : description;
      formattedBody = formatMultiParagraphText(rawBody, title);
    } else {
      formattedBody = extractGoogleNewsClusterSubtitles(description, title);
    }

    if (formattedBody && isSystemErrorNoise(formattedBody)) continue;

    const correctedCat = smartCorrectCategory(srcConfig.category, title, formattedBody, xmlCategory, srcConfig.sourceName);
    const displaySourceName = normalizeDisplaySourceName(srcConfig.sourceName, correctedCat);

    let ts = nowMs;
    if (pubDateStr) {
      const parsedTime = Date.parse(pubDateStr);
      if (!isNaN(parsedTime)) ts = parsedTime > nowMs ? nowMs : parsedTime;
    }

    const formattedTime = formatHkShort(ts);
    const isDefaultOneAm = formattedTime.includes(" 01:00") || formattedTime.includes(" 00:00") || formattedTime.includes(" 08:00");

    results.push({
      category: correctedCat,
      _origCategory: srcConfig.category,
      xmlCategory,
      sourceName: displaySourceName,
      statGroup: srcConfig.statGroup || srcConfig.sourceName,
      needTranslate: !!srcConfig.needTranslate,
      priority: srcConfig.priority || 5,
      title,
      body: formattedBody,
      link,
      timestamp: ts,
      timeStr: formattedTime,
      isDefaultOneAm,
      _rssCrhkHint: !!rssCrhkHint,
      _rssReutersHint: !!rssReutersHint
    });
  }
  return results;
}

function unwrapRedirectUrl(url) {
  if (!url) return "";
  const match = url.match(/[?&]url=([^&]+)/i);
  if (match && match[1]) {
    try { return decodeURIComponent(match[1]); } catch (e) {}
  }
  return url;
}

function isScoreOnlyHighlightTitle(title) {
  if (!title) return false;
  const t = title.trim();
  const hasActionWord = /(勝|負|和|挫|敗|取|贏|輸|敵|殺|破|入球|建功|領先|反勝|大勝|險勝|迫和|言和|出局|晉級|奪冠|連勝|連敗|傷|罰|紀錄|雙雙|得分)/.test(t);
  if (hasActionWord) return false;
  return /\b\d{1,2}\s*[:\-－比]\s*\d{1,2}\b/.test(t) && t.length <= 26;
}

function isBreakingOrMajorNews(title, body) {
  if (isRetrospectiveTitle(title)) return false;
  const combined = (title || "") + " " + (body || "");
  return BREAKING_VIP_KEYWORDS.some(kw => combined.includes(kw));
}

async function resolveGoogleNewsUrls(items) {
  const gnewsTargets = [];
  items.forEach((item, index) => {
    if (item.link && item.link.includes("news.google.com")) {
      const m = item.link.match(/\/articles\/([a-zA-Z0-9_-]+)/);
      if (m && m[1]) {
        gnewsTargets.push({ index, articleId: m[1], url: "https://news.google.com/rss/articles/" + m[1] });
      }
    }
  });

  if (gnewsTargets.length === 0) return;

  const pageReqs = gnewsTargets.map(t => ({
    url: t.url,
    headers: { "User-Agent": BROWSER_UA }
  }));
  const pageResponses = await fetchBatch(pageReqs, 10, 10000);

  const rpcRequests = [];
  const rpcTargetMap = [];

  pageResponses.forEach((res, i) => {
    if (!res || res.status !== 200) return;
    const sgMatch = res.text.match(/data-n-a-sg=["']([^"']+)["']/);
    const tsMatch = res.text.match(/data-n-a-ts=["']([^"']+)["']/);
    if (sgMatch && tsMatch) {
      const isForeignTarget = !!(items[gnewsTargets[i].index] && items[gnewsTargets[i].index].needTranslate);
      const glLang = isForeignTarget ? "en-US" : "zh-HK";
      const glCountry = isForeignTarget ? "US" : "HK";
      const glCeid = isForeignTarget ? "US:en" : "HK:zh-Hant";
      const innerPayload = ["garturlreq", [[glLang, glCountry, ["FINANCE_TOP_INDICES", "WEB_TEST_1_0_0"], null, null, 1, 1, glCeid, null, 480, null, null, null, null, null, 0, 1], glLang, glCountry, 1, [2, 4, 8], 1, 1, null, 0, 0, null, 0], gnewsTargets[i].articleId, Number(tsMatch[1]), sgMatch[1]];
      const fReq = [[["Fbv4je", JSON.stringify(innerPayload), null, "generic"]]];
      rpcRequests.push({
        url: "https://news.google.com/_/DotsSplashUi/data/batchexecute?rpcids=Fbv4je",
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": BROWSER_UA
        },
        body: "f.req=" + encodeURIComponent(JSON.stringify(fReq))
      });
      rpcTargetMap.push(gnewsTargets[i].index);
    }
  });

  if (rpcRequests.length === 0) return;
  const rpcResponses = await fetchBatch(rpcRequests, 10, 10000);
  rpcResponses.forEach((res, i) => {
    if (!res || res.status !== 200) return;
    const urlMatch = res.text.replace(/\\"/g, '"').replace(/\\\\/g, "\\").match(/\["garturlres","(https?:\/\/[^"]+)"/);
    if (urlMatch && urlMatch[1]) items[rpcTargetMap[i]].link = ensureSafeUrl(urlMatch[1]);
  });
}

async function enrichArticlesDeepContent(items, nowMs) {
  const targets = [];
  items.forEach((item, index) => {
    item.body = stripVideoFallbackNoise(item.body);
    const needsWireVerify = item.link && (
      (item.link.includes("yahoo.com") && (item.statGroup === "商業電台" || item.statGroup === "路透社 Reuters")) ||
      (item.link.includes("aol.com") && (item.statGroup === "路透社 Reuters" || item.statGroup === "美聯社 AP News")) ||
      (item.link.includes("channelnewsasia.com") && item.statGroup === "路透社 Reuters")
    );
    const needsTitleFix = isMalformedHeadline(item.title);
    if ((needsDeepContentFetch(item.body) || item.isDefaultOneAm || needsWireVerify || needsTitleFix) &&
        item.link && item.link.startsWith("http") && !item.link.includes("news.google.com")) {
      const safeLink = ensureSafeUrl(item.link);
      if (safeLink) {
        item.link = safeLink;
        targets.push({ index, url: safeLink });
      }
    }
  });

  if (targets.length === 0) return;

  const requests = targets.map(t => ({
    url: t.url,
    headers: {
      "User-Agent": BROWSER_UA,
      "Accept-Language": "zh-HK,zh-TW;q=0.9,zh;q=0.8,en;q=0.7"
    }
  }));

  const responses = await fetchBatch(requests, 12, 12000);
  responses.forEach((res, i) => {
    if (!res || res.status !== 200) return;
    const item = items[targets[i].index];
    const html = res.text;

    if (item.link.includes("hkej.com") && (/\/dailynews\//i.test(item.link) || /閱讀全文請先登入或訂閱|（節錄）全文共/.test(html))) {
      item._rejectArticle = true;
      return;
    }

    if (isAm730NonNews(item.title, item.link, item.body) || isTheCollectiveNonNews(item.link)) {
      item._rejectArticle = true;
      return;
    }

    if (item.link.includes("881903.com") && /(\/program\/|\/my903\/|\/column\/|\/live\/|\/song\/|\/video\/|\/multimedia\/|\/entertainment\/|\/podcast\/|\/highlight\/|\/gallery\/)/i.test(item.link)) {
      item._rejectArticle = true;
      return;
    }

    if (isMalformedHeadline(item.title)) {
      const fixedTitle = extractRealHeadlineFromHtml(html);
      if (fixedTitle) {
        item.title = fixedTitle;
      }
    }

    if (item.statGroup === "路透社 Reuters" && (item.link.includes("aol.com") || item.link.includes("yahoo.com"))) {
      const headHtml = (html.match(/<head[\s\S]*?<\/head>/i) || [""])[0];
      const ldJsonBlocks = (html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || []).join(" ");
      const attrHtml = (html.match(/<div[^>]+class=["'][^"']*(?:caas-attr|byline|provider)[^"']*["'][^>]*>[\s\S]{0,1800}<\/div>/gi) || []).join(" ");
      const metaAndLd = item.link + " " + headHtml + " " + ldJsonBlocks + " " + attrHtml;
      const hasJunkProvider = /(BuzzFeed|Bored\s*Panda|YourTango|Delish|Tasting\s*Table|Parade|Page\s*Six|Best\s*Life|HuffPost|Daily\s*Mail|Eat\s*This|Media\s*OutReach|PR\s*Newswire|Business\s*Wire|GlobeNewswire)/i.test(metaAndLd);
      if (hasJunkProvider) {
        item._rejectArticle = true;
        return;
      }
      const isConsentOrBlocked = /consent\.yahoo\.com|guce\.yahoo\.com|guce\.aol\.com|Continue to (?:Yahoo|AOL)|Before you continue|Just a moment\.\.\.|cf-browser-verification/i.test(html.slice(0, 8000));
      if (isConsentOrBlocked) {
        item._rejectArticle = true;
        return;
      }
      const nonReutersProvider = /"(?:provider|publisher|author)"\s*:\s*\{[^}]*(?:The Guardian|CNN|USA Today|Associated Press|Bloomberg|Fox News|NBC News|CBS News|ABC News|HuffPost|BuzzFeed|Daily Mail|Business Insider|Politico|Axios|Newsweek|People)/i.test(ldJsonBlocks);
      const hasReutersInLd = /"(?:provider|publisher|author)"\s*:\s*\{[^}]*Reuters/i.test(ldJsonBlocks);
      if (nonReutersProvider && !hasReutersInLd) {
        item._rejectArticle = true;
        return;
      }
      const hasReutersCredit = hasReutersInLd ||
                               /\bReuters\b/i.test(ldJsonBlocks + " " + attrHtml + " " + headHtml) ||
                               /reuters\.com/i.test(ldJsonBlocks + " " + attrHtml) ||
                               /alt=["'][^"']*Reuters[^"']*["']|title=["'][^"']*Reuters[^"']*["']/i.test(attrHtml) ||
                               /\b(?:By\s+Reuters|\(Reuters\))\b/i.test(html.slice(0, 28000));
      if (!hasReutersCredit) {
        item._rejectArticle = true;
        return;
      }
      item._verifiedWire = true;
    }

    if (item.statGroup === "路透社 Reuters" && item.link.includes("channelnewsasia.com")) {
      const isBlocked = /Just a moment\.\.\.|cf-browser-verification|Attention Required! \| Cloudflare|Access Denied/i.test(html.slice(0, 8000));
      if (isBlocked) {
        item._rejectArticle = true;
        return;
      }
      const ldJsonBlocks = (html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || []).join(" ");
      const plainCna = stripHtmlTags(html);
      const isSourceReuters = /\bSource\s*:\s*Reuters\b/i.test(plainCna) ||
                              /"source"\s*:\s*"Reuters"/i.test(html) ||
                              /"author"\s*:\s*\[?\s*\{\s*"@type"\s*:\s*"Organization"\s*,\s*"name"\s*:\s*"Reuters"/i.test(ldJsonBlocks);
      const isSourceCna = /\bSource\s*:\s*CNA\b/i.test(plainCna);
      const isSourceAfp = /\bSource\s*:\s*AFP\b/i.test(plainCna);
      if (!isSourceReuters || isSourceCna || isSourceAfp) {
        item._rejectArticle = true;
        return;
      }
      item._verifiedWire = true;
    }

    if (item.statGroup === "美聯社 AP News" && item.link.includes("aol.com")) {
      const ldJsonBlocks = (html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || []).join(" ");
      const isConsentOrBlocked = /consent\.yahoo\.com|guce\.yahoo\.com|guce\.aol\.com|Continue to (?:Yahoo|AOL)|Before you continue|Just a moment\.\.\.|cf-browser-verification/i.test(html.slice(0, 8000));
      if (isConsentOrBlocked) {
        item._rejectArticle = true;
        return;
      }
      const hasApInLd = /"(?:provider|publisher|author|sourceOrganization|creator)"\s*:\s*(?:\[?\s*\{[^}]*Associated Press|"Associated Press"|"The Associated Press")/i.test(ldJsonBlocks);
      const hasApDateline = /\(AP\)\s*[—–-]/.test(html.slice(0, 35000));
      const nonApProvider = /"(?:provider|publisher|author)"\s*:\s*\{[^}]*(?:Reuters|AFP|Agence France-Presse|The Guardian|CNN|USA Today|Bloomberg|Fox News|NBC News|CBS News|HuffPost|BuzzFeed|Daily Mail|Business Insider|Politico|Axios|Newsweek|People|Entertainment Weekly)/i.test(ldJsonBlocks);
      if ((!hasApInLd && !hasApDateline) || (nonApProvider && !hasApInLd)) {
        item._rejectArticle = true;
        return;
      }
      item._verifiedWire = true;
    }

    if (item.statGroup === "商業電台" && item.link.includes("yahoo.com")) {
      const headHtml = (html.match(/<head[\s\S]*?<\/head>/i) || [""])[0];
      const ldJsonBlocks = (html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || []).join(" ");
      const attrHtml = (html.match(/<div[^>]+class=["'][^"']*caas-attr[^"']*["'][^>]*>[\s\S]{0,1500}<\/div>/gi) || []).join(" ");
      const ldProviderMeta = (ldJsonBlocks.match(/"(?:provider|publisher|author)"\s*:\s*\{[^}]*\}/gi) || []).join(" ");
      const providerCheckArea = (ldProviderMeta || ldJsonBlocks) + " " + attrHtml;
      const hasNonCrhkProvider = /(Media\s*OutReach|PR\s*Newswire|Business\s*Wire|GlobeNewswire|ACCESSWIRE|ACN\s*Newswire|美通社|unwire|New\s*MobileLife|ezone|PCM|TechRitual|流動日報|Price\.com|香港01|星島|東網|東方日報|巴士的報|橙新聞|明報|經濟日報|信報|頭條日報|am730|Now\s*新聞|有線新聞|香港電台|RTHK|點新聞|大公|文匯|中通社)/i.test(providerCheckArea);
      if (hasNonCrhkProvider) {
        item._rejectArticle = true;
        return;
      }
      const isConsentOrBlocked = /consent\.yahoo\.com|guce\.yahoo\.com|Continue to Yahoo|Before you continue/i.test(html.slice(0, 6000));
      if (isConsentOrBlocked) {
        if (!item._rssCrhkHint) item._rejectArticle = true;
        return;
      }
      const hasCrhkCredit = /(?:商業電台|商台新聞|商台|Commercial\s*Radio|881903)/i.test(ldJsonBlocks + " " + attrHtml + " " + headHtml) ||
                            /alt=["'][^"']*(?:商業電台|商台|881903)[^"']*["']|title=["'][^"']*(?:商業電台|商台|881903)[^"']*["']/i.test(html);
      if (!hasCrhkCredit && !item._rssCrhkHint) {
        item._rejectArticle = true;
        return;
      }
      if (hasCrhkCredit) item._verifiedCrhk = true;
    }

    const realTs = extractRealPublishTimestamp(html, nowMs);
    if (realTs) {
      item.timestamp = realTs;
      item.timeStr = formatHkShort(realTs);
      item.isDefaultOneAm = false;
    }

    const maxParas = item.needTranslate ? 12 : 7;
    let extracted = extractArticleParagraphsFromHtml(html, item.title, maxParas, item.link);
    if (!extracted || isSystemErrorNoise(extracted)) return;
    extracted = cleanTruncatedTail(stripVideoFallbackNoise(extracted));

    if (!item.needTranslate && !hasEnoughChinese(item.title, extracted)) return;

    const oldBody = (item.body || "").trim();
    const oldIncomplete = /(\.{2,}|…)\s*$/.test(oldBody) || !/[。！？!?”"」』）)】\]\.]$/.test(oldBody);
    const newComplete = !/(\.{2,}|…)\s*$/.test(extracted) && /[。！？!?”"」』）)】\]\.]$/.test(extracted);

    if (extracted.length > oldBody.length || (oldIncomplete && newComplete && extracted.length >= 45)) {
      item.body = extracted;
    }
  });
}

function extractArticleParagraphsFromHtml(html, articleTitle, maxParas, articleUrl = "") {
  if (!html) return "";
  const paraLimit = maxParas || 7;

  const nextDataMatch = html.match(/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (nextDataMatch && nextDataMatch[1]) {
    try {
      const paraMatches = nextDataMatch[1].match(/"text"\s*:\s*"((?:[^"\\]|\\.)*)"/g);
      if (paraMatches && paraMatches.length > 0) {
        const hk01Paras = [];
        for (const pm of paraMatches) {
          const valMatch = pm.match(/"text"\s*:\s*"((?:[^"\\]|\\.)*)"/);
          if (valMatch && valMatch[1]) {
            const decodedP = stripVideoFallbackNoise(stripHtmlTags(JSON.parse('"' + valMatch[1] + '"'))).trim();
            if (decodedP.length >= 22 && !isBoilerplateParagraph(decodedP) &&
                (!articleTitle || decodedP !== articleTitle.trim()) && !hk01Paras.includes(decodedP)) {
              hk01Paras.push(decodedP);
            }
          }
          if (hk01Paras.length >= paraLimit) break;
        }
        if (hk01Paras.length >= 2) return hk01Paras.join("\n\n");
      }
    } catch (e) {}
  }

  const cleanedHtml = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "")
    .replace(/<twitter-widget[\s\S]*?<\/twitter-widget>/gi, "")
    .replace(/<form[\s\S]*?<\/form>/gi, "")
    .replace(/<button[\s\S]*?<\/button>/gi, "")
    .replace(/<section[^>]+class=["'][^"']*(?:in-article-games|newsletter|whatsapp|subscription|related|promo)[^"']*["'][^>]*>[\s\S]*?<\/section>/gi, "")
    .replace(/<div[^>]+data-desc=["']熱門推播["'][^>]*>[\s\S]*?<\/div>/gi, "")
    .replace(/<div[^>]+class=["'][^"']*(?:related|in-article-games|newsletter|whatsapp|subscription|caas-attr|caas-share|share-bar)[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/<iframe[^>]*\/?>/gi, "")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
    .replace(/<video[\s\S]*?<\/video>/gi, "")
    .replace(/<figure[\s\S]*?<\/figure>/gi, "")
    .replace(/<figcaption[\s\S]*?<\/figcaption>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<header[\s\S]*?<\/header>/gi, "")
    .replace(/<nav[\s\S]*?<\/nav>/gi, "")
    .replace(/<footer[\s\S]*?<\/footer>/gi, "")
    .replace(/<aside[\s\S]*?<\/aside>/gi, "");

  // 新加坡 CNA 轉載路透社正文鎖定：優先僅從 text-long 正文區塊抽段，避開頁尾遊戲、電子報與 WhatsApp 推廣元件
  if (articleUrl && articleUrl.includes("channelnewsasia.com")) {
    const cnaBlocks = cleanedHtml.match(/<div[^>]+class=["'][^"']*\btext-long\b[^"']*["'][^>]*>[\s\S]*?<\/div>/gi) || [];
    if (cnaBlocks.length > 0) {
      const cnaParas = [];
      for (const blk of cnaBlocks) {
        if (/in-article-games|whatsapp|newsletter|subscription/i.test(blk)) continue;
        const pts = extractCleanPTags(blk, articleTitle, paraLimit - cnaParas.length);
        for (const pt of pts) {
          if (!cnaParas.includes(pt)) cnaParas.push(pt);
          if (cnaParas.length >= paraLimit) break;
        }
        if (cnaParas.length >= paraLimit) break;
      }
      if (cnaParas.length >= 2) return cnaParas.join("\n\n");
    }
  }

  // AOL / Yahoo 正文容器鎖定：直接切入 caas-body 並截斷於頁尾推薦前，隔絕頁頂社交分享時間列
  if (articleUrl && (articleUrl.includes("aol.com") || articleUrl.includes("yahoo.com"))) {
    const caasIdx = cleanedHtml.search(/<div[^>]+class=["'][^"']*\bcaas-body\b[^"']*["'][^>]*>/i);
    if (caasIdx !== -1) {
      let caasSlice = cleanedHtml.slice(caasIdx);
      const endIdx = caasSlice.search(/<(?:div|section)[^>]+class=["'][^"']*(?:caas-readmore|caas-footer|caas-content-footer|caas-da)[^"']*["']/i);
      if (endIdx !== -1) caasSlice = caasSlice.slice(0, endIdx);
      const caasParas = extractCleanPTags(caasSlice, articleTitle, paraLimit);
      if (caasParas.length >= 2) return caasParas.join("\n\n");
    }
  }

  const ltnMatch = cleanedHtml.match(/<div[^>]+data-desc=["']內容頁["'][^>]*>([\s\S]*?)<\/div>/i);
  if (ltnMatch && ltnMatch[1]) {
    const ltnParas = extractCleanPTags(ltnMatch[1], articleTitle, 7);
    if (ltnParas.length >= 2) return ltnParas.join("\n\n");
  }

  const setnMatch = cleanedHtml.match(/<div[^>]+id=["']Content1["'][^>]*>([\s\S]*?)<\/div>/i);
  if (setnMatch && setnMatch[1]) {
    const setnParas = extractCleanPTags(setnMatch[1], articleTitle, 7);
    if (setnParas.length >= 2) return setnParas.join("\n\n");
  }

  const nowMatch = cleanedHtml.match(/<div[^>]+class=["'][^"']*newsLeading[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  if (nowMatch && nowMatch[1]) {
    const nowText = formatMultiParagraphText(nowMatch[1], articleTitle);
    if (nowText.length >= 35) return nowText;
  }

  const jsonLdMatch = html.match(/"articleBody"\s*:\s*"((?:[^"\\]|\\.)*)"/i);
  if (jsonLdMatch && jsonLdMatch[1]) {
    try {
      const formatted = formatMultiParagraphText(JSON.parse('"' + jsonLdMatch[1] + '"'), articleTitle, paraLimit);
      if (formatted.length >= 60 && !/(\.{2,}|…)\s*$/.test(formatted) && /[。！？!?”"」』）)】\)\.]$/.test(formatted)) {
        return formatted;
      }
    } catch (e) {}
  }

  const articleTagMatch = cleanedHtml.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  if (articleTagMatch && articleTagMatch[1]) {
    const artParas = extractCleanPTags(articleTagMatch[1], articleTitle, paraLimit);
    if (artParas.length >= 2) return artParas.join("\n\n");
    if (artParas.length === 1 && artParas[0].length >= 85) return formatMultiParagraphText(artParas[0], articleTitle, paraLimit);
  }

  const paragraphs = extractCleanPTags(cleanedHtml, articleTitle, paraLimit);
  if (paragraphs.length >= 2) return paragraphs.join("\n\n");
  if (paragraphs.length === 1 && paragraphs[0].length >= 110) return formatMultiParagraphText(paragraphs[0], articleTitle, paraLimit);

  let metaDesc = "";
  const ogMatch = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ||
                  html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:description["']/i) ||
                  html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
  if (ogMatch && ogMatch[1]) {
    metaDesc = cleanTruncatedTail(formatMultiParagraphText(decodeHtmlEntities(ogMatch[1]), articleTitle));
  }

  if (paragraphs.length === 1) {
    const p0 = cleanTruncatedTail(paragraphs[0]);
    const p0Complete = /[。！？!?”"」』）)】\)]$/.test(p0);
    const metaComplete = /[。！？!?”"」』）)】\)]$/.test(metaDesc);
    if (p0Complete && !metaComplete && p0.length >= 40) return p0;
    return metaDesc.length > p0.length ? metaDesc : p0;
  }
  return metaDesc;
}

function extractCleanPTags(htmlBlock, articleTitle, maxParas) {
  const paragraphs = [];
  const pRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;
  let match;
  while ((match = pRegex.exec(htmlBlock)) !== null) {
    // 先保留 <br> 斷行標記再一次過剝離 HTML 標籤，避免跨行屬性（如 class="in-article-games..." / href="javascript:;"）被斬斷漏出
    const normalizedInner = match[1].replace(/<br\s*\/?>/gi, " __RNEWS_BR__ ");
    const strippedInner = stripHtmlTags(normalizedInner);
    const subChunks = strippedInner.split(/\s*__RNEWS_BR__\s*/);
    for (const rawChunk of subChunks) {
      const pText = stripVideoFallbackNoise(rawChunk).trim();
      if (/^By\s+[A-Z][a-zA-Z.'-]+(?:(?:,\s*|\s+and\s+|\s+)[A-Z][a-zA-Z.'-]+){0,8}$/.test(pText)) continue;
      if (pText.length < 18 || isBoilerplateParagraph(pText)) continue;
      if (articleTitle && pText === articleTitle.trim()) continue;
      if (!paragraphs.includes(pText)) paragraphs.push(pText);
      if (paragraphs.length >= (maxParas || 7)) break;
    }
    if (paragraphs.length >= (maxParas || 7)) break;
  }
  return paragraphs;
}

function stripVideoFallbackNoise(text) {
  if (!text) return "";
  return text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&ndash;/gi, "–")
    .replace(/&mdash;/gi, "—")
    .replace(/&hellip;/gi, "…")
    .replace(/&lsquo;/gi, "‘")
    .replace(/&rsquo;/gi, "’")
    .replace(/&ldquo;/gi, "“")
    .replace(/&rdquo;/gi, "”")
    .replace(/&bull;/gi, "•")
    .replace(/&middot;/gi, "·")
    .replace(/&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/^\d+\s*(?:Shares?|分享)\s+[^\n]{0,220}?(?:\[(?:UTC|GMT|EST|EDT|PST|PDT|CST|CDT|MST|MDT|香港時間)\]|\b(?:UTC|GMT|EST|EDT|PST|PDT)\b)\s*/gim, "")
    .replace(/^\d+\s+Share\s+(?:[^\n]{0,160}?\s+)?(?:Updated\s+)?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),?\s+[A-Za-z]+\s+\d{1,2},\s+\d{4}\s+at\s+\d{1,2}:\d{2}\s*(?:AM|PM)\s+\[?(?:UTC|GMT|EST|EDT|PST|PDT)\]?\s*/gim, "")
    .replace(/^By\s+[A-Z][a-zA-Z.'-]+(?:(?:,\s*|\s+and\s+|\s+)[A-Z][a-zA-Z.'-]+){0,8}\s+(?=By\s+[A-Z])/gm, "")
    .replace(/^Our Standards:\s*The Thomson Reuters[\s\S]*$/gim, "")
    .replace(/^Copyright\s+\d{4}\s+The Associated Press[\s\S]*$/gim, "")
    .replace(/^Associated Press text,\s*photo[\s\S]*$/gim, "")
    .replace(/^___\s*Follow AP[\s\S]*$/gim, "")
    .replace(/^___+[\s\S]{0,200}(?:Follow AP|AP\s+(?:soccer|sports|world|news)|https?:\/\/(?:x\.com|twitter\.com|apnews\.com))[\s\S]*$/gim, "")
    .replace(/^___+\s*$/gm, "")
    .replace(/^[^\n]{1,60}(?:個人網頁|個人主頁|社交網頁|X\s*帳號|Twitter\s*帳號)\s*[：:]\s*(?:https?:\/\/\S+)?\s*$/gim, "")
    .replace(/^[A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+){1,3}\s+(?:is\s+at|can\s+be\s+reached\s+at)\s+https?:\/\/\S+\s*$/gim, "")
    .replace(/^AP\s+(?:soccer|sports|world\s+news|news)\s*:\s*https?:\/\/\S+\s*$/gim, "")
    .replace(/^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com|t\.co|instagram\.com|threads\.net|apnews\.com\/hub)\/\S*\s*$/gim, "")
    .replace(/^(?:class|href|id|style|target|rel|onclick|src|data-[a-z0-9-]+|aria-[a-z0-9-]+)\s*=\s*["'][^"']*["']\s*$/gim, "")
    .replace(/^[^\n]*in-article-games[^\n]*$/gim, "")
    .replace(/^(?:Crack the word, one row at a time|Create words using the given letters|Tiny puzzle, mighty brain teaser|Small grid, big challenge|Spot as many words as you can|Play\s+CNA\s+games?)\s*$/gim, "")
    .replace(/^(?:Get our pick of top stories[^\n]*inbox[^\n]*|Stay updated with notifications for breaking news[^\n]*|Get WhatsApp alerts[^\n]*|Join our WhatsApp[^\n]*|Follow us on WhatsApp[^\n]*|Subscribe to our newsletter[^\n]*|Download the CNA app[^\n]*)$/gim, "")
    .replace(/^(?:訂閱收件箱精選頭條[^\n]*|接收突發新聞及最佳故事[^\n]*|接收\s*WhatsApp\s*(?:警報|通知|快訊)[^\n]*|加入[^\n]*WhatsApp[^\n]*)$/gim, "")
    .replace(/^Source\s*:\s*Reuters(?:\s*\/\s*[a-z]{2,4})?\s*$/gim, "")
    .replace(/<\/?(?:div|img|a|p|span|figure|figcaption|iframe|script|style|source|picture|video|audio|blockquote|table|tr|td|ul|ol|li|section|article|header|footer|aside)\b[^>]*>/gi, "")
    .replace(/請同意我們的隱私權規範[，,]?\s*才能啟用聽新聞的功能[。.]?\s*/g, "")
    .replace(/^[^\n]*撰文[：:][^\n]*出版[：:]\s*202\d-\d{2}-\d{2}[^\n]*\n*/gm, "")
    .replace(/^(?:在\s*Google\s*(?:新聞)?\s*)?追蹤《香港01》\s*/gm, "")
    .replace(/^Your browser does not support iframes\.?\s*$/gim, "")
    .replace(/Your browser does not support iframes\.?/gi, "")
    .replace(/^(?:首次上稿\s*\d{2,4}[-/]\d{1,2}(?:[-/]\d{1,2})?\s*\d{1,2}:\d{2}\s*)?(?:更新時間\s*\d{2,4}[-/]\d{1,2}(?:[-/]\d{1,2})?\s*\d{1,2}:\d{2}\s*)+/gm, "")
    .replace(/^首次上稿\s*\d{2,4}[-/]\d{1,2}(?:[-/]\d{1,2})?\s*\d{1,2}:\d{2}\s*/gm, "")
    .replace(/除以下公眾假期外，其餘日子照常出刊[：:]?\s*/g, "")
    .replace(/休刊日[：:][^\n]*\n?/g, "")
    .replace(/《信報》網上版及流動版於休刊日[^\n]*\n?/g, "")
    .replace(/閱讀全文請先登入或訂閱《信報》網上版[\s\S]*$/g, "")
    .replace(/（節錄）全文共\s*\d+\s*字[\s\S]*$/g, "")
    .replace(/©\s*Now\s*TV\s*Limited[\s\S]*$/gi, "")
    .replace(/繼續訪問\/使用本網站，即表示閣下同意其使用cookies[\s\S]*$/gi, "")
    .replace(/要了解更多有關閣下如何管理cookies設置[\s\S]*$/gi, "")
    .replace(/^[\s\S]{0,280}（[^）]{0,35}(?:提供|翻攝|攝|法新社|路透|美聯社|歐新社|資料照|取自[^）]*)）\s*(?=〔(?:記者|體育中心|編譯|即時新聞|綜合))/g, "")
    .replace(/為達最佳瀏覽效果，建議使用[^\n]*瀏覽器。?/g, "")
    .replace(/不用抽\s*不用搶[^\n]*按我看活動辦法/g, "")
    .replace(/此網頁已閒置超過\s*\d+\s*分鐘[\s\S]*$/g, "")
    .replace(/([。！？！」』])\s*\?{2,}[\s\S]*$/g, "$1")
    .replace(/\?{3,}[\s\S]*$/g, "")
    .replace(/https?:\/\/t\.co\/[a-zA-Z0-9]+[\s\S]*$/g, "")
    .replace(/—\s*[^\n]*\(@[A-Za-z0-9_]+\)\s*[A-Z][a-z]+\s+\d{1,2},\s*\d{4}[\s\S]*$/g, "")
    .replace(/\(@[A-Za-z0-9_]+\)\s*[A-Z][a-z]+\s+\d{1,2},\s*\d{4}[\s\S]*$/g, "")
    .replace(/請繼續往下閱讀\.{0,3}\s*/g, "")
    .replace(/displayDFP\([^)]*\)\s*;?/gi, "")
    .replace(/googletag\.cmd\.push\([^)]*\)\s*;?/gi, "")
    .replace(/【更多內容\s*請見影片】/g, "")
    .replace(/訂閱【自由追新聞】[\s\S]*/g, "")
    .replace(/全新的視界！新聞話題不漏接[\s\S]*/g, "")
    .replace(/To view this video please enable JavaScript,?\s*and consider upgrading to a web browser that supports HTML5 video\.?/gi, "")
    .replace(/To view this video please enable JavaScript[\s\S]*?HTML5 video\.?/gi, "")
    .replace(/We're sorry but [\s\S]*?without JavaScript enabled\.?\s*(Please enable it to continue\.?)?/gi, "")
    .replace(/We're sorry but the website doesn't work properly[\s\S]*/gi, "")
    .replace(/娛樂星聞\s*iNEWS\s*祝你健康\s*三立導讀[\s\S]*?(?=\n|$)/gi, "")
    .replace(/（圖／[^）]*）\s*導覽目錄：?/g, "")
    .replace(/導覽目錄：?/g, "")
    .replace(/圖片來源：[^\n]+\s*圖片說明：[^\n]+/g, "")
    .replace(/^圖片來源：[^\n]+$/gm, "")
    .replace(/^圖片說明：[^\n]+$/gm, "")
    .replace(/^Image source,[^\n]+$/gm, "")
    .replace(/^Image caption,[^\n]+$/gm, "")
    .replace(/^[\s.…·•\-—?]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isVideoProgramTitle(title) {
  if (!title) return false;
  const t = title.trim();
  if (/^(LIVE\s*[-｜|／/]|直播\s*[-｜|／/]|【直播】|【LIVE】|【重溫】|\[重溫\]|重溫\s*[-｜|:：])/i.test(t)) return true;
  if (/(?:壞合集|精華合集|合集\s*[！!]|第\s*\d+\s*輯|\bep\s*\d+\b)/i.test(t)) return true;
  return VIDEO_ONLY_PROGRAMS.some(prog => t.includes(prog));
}

function isPromoOrBilingualNoise(title, link, body) {
  const t = (title || "").trim();
  const b = (body || "").trim();
  let decodedLink = "";
  try { decodedLink = decodeURIComponent(link || ""); } catch (e) { decodedLink = link || ""; }

  // 過濾自由時報「中英對照讀新聞》」等雙語英語學習專欄
  if (/(?:中英對照讀新聞|中英對照\s*[》〉】:]|雙語讀新聞|新聞英語\s*[》〉】:])/.test(t)) {
    return true;
  }

  // 精準過濾三立「頭條新聞》今日各大報頭版一覽」等多報頭版大雜燴合集（避免誤殺正常單篇新聞）
  if (/(?:各大報頭版(?:一覽|總覽|焦點|要聞))|^頭條新聞\s*[》〉】]/.test(t)) {
    return true;
  }

  // 過濾美聯社純相片圖集
  if (/\b(?:top\s+photos\s+of\s+the\s+(?:day|week)|photos\s+of\s+the\s+(?:day|week)|in\s+photos|photo\s+gallery|AP\s+photojournalists)\b/i.test(t)) {
    return true;
  }

  // 封鎖香港01 消費推廣／著數軟文網址路徑
  if (/hk01\.com/i.test(decodedLink) && /\/(?:數碼生活|科技玩物|好食玩飛|購物|著數優惠|優惠|飲食|旅遊|01撐企業|品牌專區|熱爆話題)\//i.test(decodedLink)) {
    return true;
  }

  // 封鎖明顯購物促銷／新品售價推廣軟文（避免誤殺樓市或一般經濟新聞）
  if (/(?:低至\s*\d+(?:\.\d+)?\s*折|新品及售價一覽|售價一覽|優惠碼|限時優惠|購物推廣|開倉大減價|快閃優惠|買一送一|消費獎賞|必買清單|著數優惠)/.test(t)) {
    return true;
  }
  if (/(?:劈價|減價|大減價)/.test(t) && /(?:手機|家電|電器|平板|耳機|手錶|電視|冷氣|嘉年華|新品|優惠|門市|網店|開倉|低至)/.test(t) && !/(?:樓價|樓市|屋苑|二手|新盤|蝕讓|業主|租金|車位)/.test(t)) {
    return true;
  }
  if (/hk01\.com/i.test(decodedLink) && b && /(?:購物推廣活動|每日限量優惠|消費獎賞及低至)/.test(b)) {
    return true;
  }

  // 封鎖全站數碼產品／手機發售規格及預訂軟文（如開價 $3,999、建議零售價、RAM+ROM 規格、官方體驗店接受預訂）
  const techText = t + " " + b;
  if (/(?:開價\s*(?:HK)?\$?\s*[\d,]+|正式登陸香港|建議零售價|強勢登場|接受預訂|預訂優惠|開賣優惠)/i.test(t) &&
      /(?:5G|mAh|IP6\d|RAM|ROM|手機|新機|平板|耳機|手錶|電視|家電|筆電|相機|Pro|Ultra|Max|HONOR|小米|Xiaomi|OPPO|vivo|realme|POCO|OnePlus|Samsung|三星|華為|HUAWEI|Sony|Motorola|Nothing)/i.test(techText)) {
    return true;
  }
  if (b && (
      /建議零售價(?:為)?\s*(?:HK)?\$?\s*[\d,]+/i.test(b) ||
      /\d+\s*GB\s*RAM\s*[+＋]\s*\d+\s*GB\s*ROM/i.test(b) ||
      /(?:官方體驗店|特約零售商|各大網店平台).{0,25}(?:接受預訂|正式發售|開賣|有售)/.test(b)
  )) {
    return true;
  }
  return false;
}

function isClickbaitListicle(title, body) {
  const t = (title || "").trim();
  const b = (body || "").trim();
  if (/^\d{1,3}\s+(?:pictures|photos|images|things|facts|ways|reasons|times|people|opinions|fails|moments|signs|mistakes|secrets|jokes|memes|foods|habits|confessions|stories|tweets|posts)\b/i.test(t)) {
    return true;
  }
  if (/^\d{1,3}\s*(?:張|條|個|件|種|大|句|幕).{0,28}(?:照片|相片|觀點|事實|秘密|失敗案例|瞬間|理由|習慣|故事|事情)/.test(t)) {
    return true;
  }
  if (b) {
    const promoHits = (b.match(/(?:Related:|The Internet Also Found:|Your Daily Brain Teaser:|相關：|相關報導：|網路發現還有：|您的每日腦力訓練：)/gi) || []).length;
    if (promoHits >= 2) return true;
    const redditUserLines = (b.match(/^—\s*[a-zA-Z0-9_-]{3,}/gm) || []).length;
    if (redditUserLines >= 2) return true;
  }
  return false;
}

function isSystemErrorNoise(text) {
  if (!text) return false;
  if (/^(?:中環解密|社評|紀曉風|獨眼香江|新聞點評)\s*[|｜]\s*202\d年/m.test(text)) return true;
  if (/(?:^|[\s！!|｜])0:00\s+[\u4e00-\u9fa5A-Za-z「『【]/.test(text)) return true;
  if (/<(?:div|img|iframe|script|figure)\s+(?:class|src|data-src|href)=/i.test(text)) return true;
  if (isClickbaitListicle("", text)) return true;
  const errKeywords = [
    "【國際外電快訊】", "此為外電即時焦點快訊",
    "am730 乃香港公信力第一的免費報紙", "獲得客觀持平的專業網上新聞",
    "now.com 財經專家分析", "集合城中最受專崇之財經評論員", "金股匯債無所不談", "每日更有醒晨推介",
    "Media OutReach Newswire", "Media OutReach", "PR Newswire", "Business Wire", "GlobeNewswire", "ACCESSWIRE", "ACN Newswire",
    "除以下公眾假期外", "休刊日：逢周日", "休刊日:", "網上版及流動版於休刊日",
    "閱讀全文請先登入或訂閱", "（節錄）全文共",
    "即表示閣下同意其使用cookies", "管理cookies設置", "Now TV Limited",
    "今集為大家Follow-Up", "今集為大家", "今集同大家", "請留意今集",
    "詳盡報道本地時事、大中華消息", "國際局勢等新聞，緊貼最新熱話",
    "To view this video please enable JavaScript", "supports HTML5 video",
    "We're sorry but the website doesn't work properly", "without JavaScript enabled",
    "Please enable it to continue", "娛樂星聞 iNEWS 祝你健康 三立導讀",
    "寶島神很大 富房網", "請見影片", "訂閱【自由追新聞】", "記得開啟小鈴鐺",
    "為達最佳瀏覽效果，建議使用", "此網頁已閒置超過5分鐘", "不用抽 不用搶",
    "【商業電台 881903 即時報道】", "【商業電台即時新聞】"
  ];
  const lower = text.toLowerCase();
  return errKeywords.some(kw => lower.includes(kw.toLowerCase()));
}

function isBoilerplateParagraph(text) {
  if (!text) return true;
  if (isSystemErrorNoise(text)) return true;
  if (/\?{4,}/.test(text) || /https?:\/\/(?:www\.)?(?:t\.co|x\.com|twitter\.com|apnews\.com\/hub)\//.test(text)) return true;
  if (/in-article-games/i.test(text) || /^(?:class|href|id|style|target|rel|onclick|data-[a-z0-9-]+|aria-[a-z0-9-]+)\s*=\s*["']/i.test(text.trim())) return true;
  if (/^[^\n]{1,60}(?:個人網頁|個人主頁|X\s*帳號|Twitter\s*帳號)\s*[：:]/i.test(text.trim())) return true;
  if (/^(?:Related:|The Internet Also Found:|Your Daily Brain Teaser:|相關：|相關報導：|網路發現還有：|您的每日腦力訓練：)/i.test(text.trim())) return true;
  if (/^(?:中環解密|社評|紀曉風|獨眼香江|新聞點評|評彈|神州觀察|商場如戰場)\s*[|｜]\s*202\d年/.test(text.trim())) return true;
  if (/撰文[：:][^\n]{1,30}出版[：:]\s*202\d-\d{2}-\d{2}/.test(text)) return true;
  const junk = [
    "am730 乃香港公信力第一的免費報紙", "獲得客觀持平的專業網上新聞",
    "now.com 財經專家分析", "集合城中最受專崇之財經評論員", "金股匯債無所不談", "每日更有醒晨推介",
    "Media OutReach Newswire", "PR Newswire", "Business Wire", "GlobeNewswire",
    "除以下公眾假期外", "休刊日：逢周日", "休刊日:", "網上版及流動版於休刊日",
    "閱讀全文請先登入或訂閱", "（節錄）全文共",
    "即表示閣下同意其使用cookies", "管理cookies設置", "Now TV Limited",
    "今集為大家", "今集同大家", "詳盡報道本地時事", "緊貼最新熱話",
    "版權所有，不得轉載", "未經授權，不得轉載", "立即下載App", "下載《香港01》App",
    "訂閱電子報", "Privacy Policy", "Terms of Use", "All rights reserved",
    "點擊瀏覽更多", "追蹤我們：", "廣告查詢", "免責聲明：", "延伸閱讀：", "星島頭條",
    "娛樂星聞", "三立導讀", "寶島神很大", "祝你健康", "導覽目錄",
    "Image source,", "Image caption,", "圖片來源：", "圖片說明：",
    "快訂閱YouTube", "開啟小鈴鐺", "自由追新聞",
    "為達最佳瀏覽效果", "不用抽 不用搶", "現在用APP看新聞", "保證天天中獎",
    "點我下載APP", "按我看活動辦法", "此網頁已閒置超過5分鐘", "熱門推播",
    "Your browser does not support iframes", "在Google新聞追蹤",
    "請同意我們的隱私權規範",
    "Crack the word, one row at a time", "Create words using the given letters",
    "Tiny puzzle, mighty brain teaser", "Small grid, big challenge", "Spot as many words as you can",
    "Get our pick of top stories", "notifications for breaking news", "Get WhatsApp alerts",
    "訂閱收件箱精選頭條", "接收突發新聞及最佳故事", "接收 WhatsApp 警報", "接收WhatsApp警報"
  ];
  const lower = text.toLowerCase();
  return junk.some(keyword => lower.includes(keyword.toLowerCase()));
}

function extractGoogleNewsClusterSubtitles(descHtml, mainTitle) {
  if (!descHtml) return "";
  const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
  const lines = [];
  let m;
  while ((m = liRegex.exec(descHtml)) !== null) {
    const line = cleanHeadline(stripHtmlTags(m[1]).trim());
    if (line && line.length > 12 && line !== mainTitle && !lines.includes(line)) {
      lines.push("• " + line);
    }
  }
  return lines.join("\n\n");
}

function splitTextIntoChunks(text, maxLen) {
  const paras = (text || "").split(/\n\n+/).map(p => p.trim()).filter(Boolean);
  const chunks = [];
  for (const p of paras) {
    if (p.length <= maxLen) {
      chunks.push(p);
    } else {
      const sentences = p.split(/(?<=[.!?])\s+/);
      let buf = "";
      for (const s of sentences) {
        if ((buf + " " + s).trim().length > maxLen && buf) {
          chunks.push(buf.trim());
          buf = s;
        } else {
          buf = buf ? buf + " " + s : s;
        }
      }
      if (buf.trim()) chunks.push(buf.trim().slice(0, maxLen));
    }
  }
  return chunks;
}

// 合併多段成批次送往免 Key 翻譯（減少請求次數，避免 12 段外電逐段斬件撞限流）
function batchParagraphsForTranslate(text, maxLen = 900) {
  const rawUnits = splitTextIntoChunks(text, maxLen);
  const batches = [];
  let buf = "";
  for (const unit of rawUnits) {
    if (!buf) {
      buf = unit;
    } else if ((buf.length + 2 + unit.length) <= maxLen) {
      buf += "\n\n" + unit;
    } else {
      batches.push(buf);
      buf = unit;
    }
  }
  if (buf) batches.push(buf);
  return batches;
}

function cleanTranslatedOutput(raw) {
  if (!raw) return "";
  let s = String(raw)
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```(?:text|markdown)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (/<think>/i.test(s)) {
    s = s.replace(/<think>[\s\S]*$/i, "").trim();
  }
  return s;
}

// 輕量常見簡轉繁（僅用於已翻譯外電，避免開源模型或免費後備線夾雜少量簡體字而誤觸簡體過濾）
const COMMON_S2T_PHRASES = [
  ["头发", "頭髮"], ["白发", "白髮"], ["黑发", "黑髮"], ["理发", "理髮"], ["脱发", "脫髮"], ["假发", "假髮"],
  ["干脆", "乾脆"], ["干燥", "乾燥"], ["干净", "乾淨"], ["干旱", "乾旱"], ["饼干", "餅乾"], ["干部", "幹部"],
  ["骨干", "骨幹"], ["实干", "實幹"], ["才干", "才幹"], ["复杂", "複雜"], ["重复", "重複"], ["复制", "複製"],
  ["复合", "複合"], ["复式", "複式"], ["恢复", "恢復"], ["复苏", "復甦"], ["复兴", "復興"], ["报复", "報復"],
  ["复仇", "復仇"], ["复工", "復工"], ["复牌", "復牌"], ["回复", "回覆"], ["答复", "答覆"], ["合并", "合併"],
  ["并购", "併購"], ["吞并", "吞併"], ["兼并", "兼併"], ["并且", "並且"], ["并非", "並非"], ["并未", "並未"],
  ["并不", "並不"], ["并无", "並無"], ["并称", "並稱"], ["并指", "並指"], ["并列", "並列"], ["以后", "以後"],
  ["之后", "之後"], ["后来", "後來"], ["后面", "後面"], ["后果", "後果"], ["后续", "後續"], ["背后", "背後"],
  ["随后", "隨後"], ["幕后", "幕後"], ["落后", "落後"], ["最后", "最後"], ["先后", "先後"], ["事后", "事後"],
  ["此后", "此後"], ["战后", "戰後"], ["赛后", "賽後"], ["售后", "售後"], ["里面", "裡面"], ["哪里", "哪裡"],
  ["这里", "這裡"], ["那里", "那裡"], ["心里", "心裡"], ["分钟", "分鐘"], ["时钟", "時鐘"], ["闹钟", "鬧鐘"],
  ["警钟", "警鐘"], ["敲响警钟", "敲響警鐘"]
];

const COMMON_S2T_CHAR_MAP = {
  "这": "這", "个": "個", "们": "們", "为": "為", "发": "發", "对": "對", "说": "說", "会": "會", "过": "過", "还": "還",
  "来": "來", "时": "時", "实": "實", "经": "經", "进": "進", "报": "報", "导": "導", "显": "顯", "计": "計", "应": "應",
  "机": "機", "车": "車", "运": "運", "铁": "鐵", "飞": "飛", "医": "醫", "学": "學", "党": "黨", "国": "國", "际": "際",
  "贸": "貿", "银": "銀", "产": "產", "业": "業", "员": "員", "资": "資", "务": "務", "环": "環", "气": "氣", "赛": "賽",
  "选": "選", "视": "視", "网": "網", "软": "軟", "数": "數", "据": "據", "电": "電", "频": "頻", "图": "圖", "标": "標",
  "圣": "聖", "诞": "誕", "历": "歷", "缤": "繽", "点": "點", "岁": "歲", "览": "覽", "节": "節", "码": "碼", "领": "領",
  "专": "專", "属": "屬", "欢": "歡", "关": "關", "键": "鍵", "动": "動", "态": "態", "辆": "輛", "广": "廣", "场": "場",
  "现": "現", "样": "樣", "觉": "覺", "认": "認", "识": "識", "问": "問", "题": "題", "边": "邊", "丽": "麗", "华": "華",
  "东": "東", "亚": "亞", "联": "聯", "总": "總", "统": "統", "议": "議", "厅": "廳", "馆": "館", "买": "買", "卖": "賣",
  "钱": "錢", "亿": "億", "万": "萬", "与": "與", "从": "從", "开": "開", "长": "長", "门": "門", "间": "間", "将": "將",
  "军": "軍", "战": "戰", "争": "爭", "袭": "襲", "击": "擊", "伤": "傷", "难": "難", "灾": "災", "响": "響", "体": "體",
  "权": "權", "条": "條", "约": "約", "协": "協", "谈": "談", "审": "審", "罚": "罰", "监": "監", "狱": "獄", "释": "釋",
  "获": "獲", "证": "證", "称": "稱", "声": "聲", "讲": "講", "话": "話", "访": "訪", "处": "處", "决": "決", "划": "劃",
  "规": "規", "则": "則", "项": "項", "设": "設", "备": "備", "卫": "衛", "护": "護", "构": "構", "组": "組", "织": "織",
  "团": "團", "队": "隊", "众": "眾", "区": "區", "欧": "歐", "湾": "灣", "岛": "島", "峡": "峽", "陆": "陸", "阶": "階",
  "级": "級", "层": "層", "线": "線", "络": "絡", "讯": "訊", "号": "號", "录": "錄", "档": "檔", "单": "單", "双": "雙",
  "两": "兩", "仅": "僅", "却": "卻", "虽": "雖", "终": "終", "续": "續", "继": "繼", "扩": "擴", "减": "減", "损": "損",
  "涨": "漲", "价": "價", "费": "費", "税": "稅", "债": "債", "贷": "貸", "汇": "匯", "储": "儲", "财": "財", "货": "貨",
  "币": "幣", "销": "銷", "购": "購", "厂": "廠", "矿": "礦", "弹": "彈", "舰": "艦", "驱": "驅", "驻": "駐", "营": "營",
  "检": "檢", "调": "調", "测": "測", "试": "試", "验": "驗", "药": "藥", "疗": "療", "诊": "診", "风": "風", "温": "溫",
  "热": "熱", "烧": "燒", "毁": "毀", "坏": "壞", "险": "險", "紧": "緊", "帮": "幫", "贫": "貧", "穷": "窮", "贵": "貴",
  "质": "質", "评": "評", "论": "論", "责": "責", "谴": "譴", "罢": "罷", "执": "執", "签": "簽", "颁": "頒", "赞": "贊",
  "绝": "絕", "闭": "閉", "锁": "鎖", "许": "許", "准": "準", "离": "離", "达": "達", "临": "臨", "远": "遠", "浅": "淺",
  "轻": "輕", "强": "強", "严": "嚴", "厉": "厲", "肃": "肅", "稳": "穩", "乱": "亂", "杂": "雜", "简": "簡", "细": "細",
  "详": "詳", "尽": "盡", "极": "極", "彻": "徹", "满": "滿", "补": "補", "贴": "貼", "赠": "贈", "奖": "獎", "励": "勵",
  "荣": "榮", "誉": "譽", "纪": "紀", "庆": "慶", "礼": "禮", "仪": "儀", "剧": "劇", "乐": "樂", "画": "畫", "书": "書",
  "诗": "詩", "词": "詞", "语": "語", "译": "譯", "读": "讀", "写": "寫", "听": "聽", "诉": "訴", "讼": "訟", "辩": "辯",
  "师": "師", "辈": "輩", "亲": "親", "妇": "婦", "婴": "嬰", "儿": "兒", "龄": "齡", "寿": "壽", "丧": "喪", "尸": "屍",
  "遗": "遺", "嘱": "囑", "润": "潤", "赔": "賠", "偿": "償", "账": "賬", "户": "戶", "额": "額", "笔": "筆", "栏": "欄",
  "页": "頁", "错": "錯", "误": "誤", "换": "換", "转": "轉", "迁": "遷", "隐": "隱", "瞒": "瞞", "骗": "騙", "诈": "詐",
  "盗": "盜", "窃": "竊", "抢": "搶", "杀": "殺", "谋": "謀", "确": "確", "该": "該", "须": "須", "愿": "願", "忧": "憂",
  "虑": "慮", "担": "擔", "惊": "驚", "惧": "懼", "愤": "憤", "谢": "謝", "让": "讓", "冲": "衝", "斗": "鬥", "殴": "毆",
  "骚": "騷", "扰": "擾", "胁": "脅", "吓": "嚇", "贿": "賄", "赂": "賂", "贪": "貪", "败": "敗", "违": "違", "辞": "辭",
  "职": "職", "竞": "競", "当": "當", "连": "連", "坛": "壇", "届": "屆", "轮": "輪", "顾": "顧", "墙": "牆", "顺": "順",
  "柜": "櫃", "头": "頭", "坠": "墜", "没": "沒", "泄": "洩", "变": "變", "涝": "澇", "飓": "颶", "龙": "龍", "雾": "霧",
  "尘": "塵", "扑": "撲", "灭": "滅", "农": "農", "粮": "糧", "饥": "飢", "断": "斷", "筹": "籌", "帐": "帳", "滞": "滯",
  "济": "濟", "养": "養", "雇": "僱", "佣": "傭", "胀": "脹", "缩": "縮", "创": "創", "净": "淨", "亏": "虧", "预": "預",
  "垄": "壟", "瘫": "癱", "痪": "瘓", "库": "庫", "云": "雲", "无": "無", "轨": "軌"
};

function convertCommonSimplifiedChars(text) {
  if (!text) return "";
  let out = String(text);
  for (const [simp, trad] of COMMON_S2T_PHRASES) {
    if (out.includes(simp)) out = out.split(simp).join(trad);
  }
  let res = "";
  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    res += COMMON_S2T_CHAR_MAP[ch] || ch;
  }
  return res;
}

const deadGeminiEndpoints = new Set();
const deadGroqModels = new Set();

function initTranslateHealth() {
  translateHealth.gemini.configured = !!((process.env.GEMINI_API_KEY || "").trim());
  translateHealth.groq.configured = !!((process.env.GROQ_API_KEY || "").trim());
}

function buildTranslateStatsPayload() {
  initTranslateHealth();
  const computeAiStatus = (slot, disabled) => {
    if (!slot.configured) return "no_key";
    if (slot.calls === 0) return "idle";
    if (slot.ok > 0 && !disabled) return "ok";
    if (slot.lastStatus === 429) return "rate_limited";
    if (slot.lastStatus === 503) return "busy";
    if (slot.ok > 0) return "ok";
    return "error";
  };

  return {
    newlyTranslated: translateHealth.newlyTranslated,
    reusedCache: translateHealth.reusedCache,
    totalForeign: translateHealth.totalForeign,
    gemini: {
      configured: translateHealth.gemini.configured,
      status: computeAiStatus(translateHealth.gemini, geminiDisabled),
      model: translateHealth.gemini.model,
      calls: translateHealth.gemini.calls,
      ok: translateHealth.gemini.ok,
      fail: translateHealth.gemini.fail,
      lastStatus: translateHealth.gemini.lastStatus
    },
    groq: {
      configured: translateHealth.groq.configured,
      status: computeAiStatus(translateHealth.groq, groqDisabled),
      model: translateHealth.groq.model,
      calls: translateHealth.groq.calls,
      ok: translateHealth.groq.ok,
      fail: translateHealth.groq.fail,
      lastStatus: translateHealth.groq.lastStatus
    },
    fallback: {
      clients5: {
        ok: engineStats.clients5,
        limited: clients5Disabled,
        lastStatus: translateHealth.fallback.clients5.lastStatus
      },
      gmobile: {
        ok: engineStats.gmobile,
        limited: gMobileDisabled,
        lastStatus: translateHealth.fallback.gmobile.lastStatus
      },
      mymemory: {
        ok: engineStats.mymemory,
        lastStatus: translateHealth.fallback.mymemory.lastStatus
      }
    }
  };
}

const STRICT_TRANSLATE_RULE =
  "所有普通英文單字與片語必須全數譯成自然流暢的香港繁體中文書面語，切勿在中文句子中夾雜未譯的普通英文詞彙（僅人名地名括註、機構縮寫或通用專稱如 AI、GDP、NATO、EU 可保留英文）。";

// 翻譯引擎 1：Gemini（主力 gemini-3.5-flash-lite，遇 429／404／400／503 自動切換至獨立配額的 gemini-flash-latest）
async function translateWithGemini(text, customInstruction = "") {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey || !text || geminiDisabled) return "";

  const endpoints = [
    {
      name: "gemini-3.5-flash-lite",
      url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`
    },
    {
      name: "gemini-flash-latest",
      url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${encodeURIComponent(apiKey)}`
    }
  ].filter(ep => !deadGeminiEndpoints.has(ep.name));

  if (endpoints.length === 0) {
    geminiDisabled = true;
    console.log("[Translate:Gemini] no active endpoints left, switching to Groq / fallbacks");
    return "";
  }

  const payload = JSON.stringify({
    contents: [{
      role: "user",
      parts: [{
        text: (customInstruction || `請將以下英文新聞準確翻譯為香港新聞常用的繁體中文書面語，保留原本段落換行，${STRICT_TRANSLATE_RULE}只輸出純繁體中文譯文，不要加入任何前綴、註解或標題：`) + "\n\n" + text
      }]
    }]
  });

  const targetList = (workingGeminiEndpoint && !deadGeminiEndpoints.has(workingGeminiEndpoint.name))
    ? [workingGeminiEndpoint, ...endpoints.filter(ep => ep.name !== workingGeminiEndpoint.name)]
    : endpoints;

  for (const ep of targetList) {
    for (let attempt = 0; attempt < 2; attempt++) {
      translateHealth.gemini.calls++;
      translateHealth.gemini.model = ep.name;

      const res = await safeFetch(ep.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload
      }, 15000);

      translateHealth.gemini.lastStatus = res.status;

      if (res.status === 200) {
        try {
          const data = JSON.parse(res.text);
          const out = cleanTranslatedOutput(data?.candidates?.[0]?.content?.parts?.[0]?.text || "");
          if (/[\u4e00-\u9fa5]/.test(out)) {
            if (!workingGeminiEndpoint || workingGeminiEndpoint.name !== ep.name) {
              workingGeminiEndpoint = ep;
              console.log(`[Translate:Gemini] locked endpoint=${ep.name}`);
            }
            geminiFailCount = 0;
            translateHealth.gemini.ok++;
            return out;
          }
        } catch (e) {}
        translateHealth.gemini.fail++;
        break;
      }

      translateHealth.gemini.fail++;
      const msg = (res.text || "").replace(/\s+/g, " ").slice(0, 140);
      console.log(`[Translate:Gemini:${ep.name}] status=${res.status} ${msg}`);

      if (res.status === 401 || res.status === 403) {
        geminiDisabled = true;
        console.log("[Translate:Gemini] auth/permission error, disabling Gemini for remaining run");
        return "";
      }
      if (res.status === 404 || res.status === 400 || res.status === 429) {
        // 按模型獨立記錄限流或失效，立即嘗試下一個 Gemini 模型（gemini-flash-latest）
        deadGeminiEndpoints.add(ep.name);
        if (workingGeminiEndpoint && workingGeminiEndpoint.name === ep.name) workingGeminiEndpoint = null;
        break;
      }
      if (res.status === 503 && attempt === 0) {
        await sleep(1000);
        continue;
      }
      break;
    }
  }

  if (deadGeminiEndpoints.size >= 2) {
    geminiDisabled = true;
    console.log("[Translate:Gemini] all models unavailable/rate-limited, switching to Groq / fallbacks");
  } else {
    geminiFailCount++;
    if (geminiFailCount >= 3) {
      geminiDisabled = true;
      console.log("[Translate:Gemini] disabled for remaining run, switching to Groq / fallbacks");
    }
  }
  return "";
}

// 翻譯引擎 2：Groq（獨立雲端第二主力：openai/gpt-oss-120b 主、qwen/qwen3.8-27b 副）
async function translateWithGroq(text, customSystemPrompt = "") {
  const apiKey = (process.env.GROQ_API_KEY || "").trim();
  if (!apiKey || !text || groqDisabled) return "";

  const models = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"].filter(m => !deadGroqModels.has(m));
  if (models.length === 0) {
    groqDisabled = true;
    console.log("[Translate:Groq] no active models left, switching to free fallbacks");
    return "";
  }

  const targetModels = (workingGroqModel && !deadGroqModels.has(workingGroqModel))
    ? [workingGroqModel, ...models.filter(m => m !== workingGroqModel)]
    : models;

  for (const modelId of targetModels) {
    const payload = JSON.stringify({
      model: modelId,
      temperature: 0.1,
      messages: [
        {
          role: "system",
          content: customSystemPrompt || `你是專業香港新聞翻譯員。請將英文新聞準確翻譯為香港新聞常用的繁體中文書面語，保留原本段落換行，${STRICT_TRANSLATE_RULE}只輸出純繁體中文譯文，切勿加入任何前綴、註解、標題或思考過程。`
        },
        {
          role: "user",
          content: text
        }
      ]
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      translateHealth.groq.calls++;
      translateHealth.groq.model = modelId;

      const res = await safeFetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`
        },
        body: payload
      }, 20000);

      translateHealth.groq.lastStatus = res.status;

      if (res.status === 200) {
        try {
          const data = JSON.parse(res.text);
          const out = cleanTranslatedOutput(data?.choices?.[0]?.message?.content || "");
          if (/[\u4e00-\u9fa5]/.test(out)) {
            if (workingGroqModel !== modelId) {
              workingGroqModel = modelId;
              console.log(`[Translate:Groq] locked model=${modelId}`);
            }
            groqFailCount = 0;
            translateHealth.groq.ok++;
            await sleep(1600);
            return out;
          }
        } catch (e) {}
        translateHealth.groq.fail++;
        break;
      }

      translateHealth.groq.fail++;
      const msg = (res.text || "").replace(/\s+/g, " ").slice(0, 140);
      console.log(`[Translate:Groq:${modelId}] status=${res.status} ${msg}`);

      if (res.status === 401 || res.status === 403) {
        groqDisabled = true;
        console.log("[Translate:Groq] auth/permission error, disabling Groq for remaining run");
        return "";
      }
      if (res.status === 404 || res.status === 400 || res.status === 429) {
        // Groq 限流或模型停用按模型獨立計算：封鎖此模型並即時切換副模型
        deadGroqModels.add(modelId);
        if (workingGroqModel === modelId) workingGroqModel = null;
        break;
      }
      if ((res.status === 503 || res.status === 502 || res.status === 500) && attempt === 0) {
        await sleep(1000);
        continue;
      }
      break;
    }
  }

  if (deadGroqModels.size >= 2) {
    groqDisabled = true;
    console.log("[Translate:Groq] all models unavailable/rate-limited, switching to free fallbacks");
  } else {
    groqFailCount++;
    if (groqFailCount >= 3) {
      groqDisabled = true;
      console.log("[Translate:Groq] disabled for remaining run, switching to free fallbacks");
    }
  }
  return "";
}

// 翻譯引擎 3：Google Chrome 擴充免 Key 接口（clients5，合併批次送出 ＋ 單段容錯）
async function translateWithGoogleClients5(text) {
  if (!text || clients5Disabled) return "";
  const batches = batchParagraphsForTranslate(text, 900);
  const translated = [];
  let anyChinese = false;
  let failedBatches = 0;

  for (const batch of batches) {
    const url = "https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=zh-TW&q=" + encodeURIComponent(batch);
    const res = await safeFetch(url, {
      headers: { "User-Agent": BROWSER_UA }
    }, 10000);

    translateHealth.fallback.clients5.lastStatus = res.status;

    if (res.status === 200 && res.text) {
      try {
        const data = JSON.parse(res.text);
        let out = "";
        if (Array.isArray(data)) {
          if (typeof data[0] === "string") out = data[0];
          else if (Array.isArray(data[0]) && typeof data[0][0] === "string") out = data[0][0];
        }
        out = out.trim();
        if (/[\u4e00-\u9fa5]/.test(out)) {
          anyChinese = true;
          translated.push(out);
          await sleep(200);
          continue;
        }
        // 個別短句／純人名署名不含中文字時容錯保留，避免整篇譯文作廢
        if (out && batch.length <= 90 && batches.length > 1) {
          translated.push(out);
          await sleep(150);
          continue;
        }
      } catch (e) {}
    } else {
      console.log(`[Translate:Clients5] status=${res.status}`);
      if (res.status === 429 || res.status === 403) {
        clients5Disabled = true;
        translateHealth.fallback.clients5.limited = true;
        return "";
      }
    }

    failedBatches++;
    if (failedBatches >= 2 || batches.length === 1) return "";
  }
  return anyChinese ? translated.join("\n\n") : "";
}

// 翻譯引擎 4：Google 行動網頁免 Key 翻譯（合併批次送出 ＋ 單段容錯）
async function translateWithGoogleMobile(text) {
  if (!text || gMobileDisabled) return "";
  const batches = batchParagraphsForTranslate(text, 900);
  const translated = [];
  let anyChinese = false;
  let failedBatches = 0;

  for (const batch of batches) {
    const url = "https://translate.google.com/m?sl=en&tl=zh-TW&hl=zh-TW&q=" + encodeURIComponent(batch);
    const res = await safeFetch(url, {
      headers: {
        "User-Agent": MOBILE_UA,
        "Accept-Language": "zh-HK,zh-TW;q=0.9,en;q=0.8"
      }
    }, 10000);

    translateHealth.fallback.gmobile.lastStatus = res.status;

    if (res.status === 200 && res.text) {
      const m = res.text.match(/<div[^>]+class=["'](?:result-container|t0)["'][^>]*>([\s\S]*?)<\/div>/i);
      if (m && m[1]) {
        const out = decodeHtmlEntities(m[1]).trim();
        if (/[\u4e00-\u9fa5]/.test(out)) {
          anyChinese = true;
          translated.push(out);
          await sleep(200);
          continue;
        }
        if (out && batch.length <= 90 && batches.length > 1) {
          translated.push(out);
          await sleep(150);
          continue;
        }
      }
    } else {
      console.log(`[Translate:GMobile] status=${res.status}`);
      if (res.status === 429 || res.status === 403) {
        gMobileDisabled = true;
        translateHealth.fallback.gmobile.limited = true;
        return "";
      }
    }

    failedBatches++;
    if (failedBatches >= 2 || batches.length === 1) return "";
  }
  return anyChinese ? translated.join("\n\n") : "";
}

// 翻譯引擎 5：MyMemory 免費開放 API（終極保底，合併批次送出 ＋ 單段容錯）
async function translateWithMyMemory(text) {
  if (!text) return "";
  const batches = batchParagraphsForTranslate(text, 440);
  const translated = [];
  let anyChinese = false;
  let failedBatches = 0;

  for (const batch of batches) {
    const url = "https://api.mymemory.translated.net/get?q=" + encodeURIComponent(batch) + "&langpair=en|zh-TW";
    const res = await safeFetch(url, {
      headers: { "User-Agent": BROWSER_UA }
    }, 10000);

    translateHealth.fallback.mymemory.lastStatus = res.status;

    if (res.status === 200 && res.text) {
      try {
        const data = JSON.parse(res.text);
        const out = (data?.responseData?.translatedText || "").trim();
        if (out && !/MYMEMORY WARNING/i.test(out) && /[\u4e00-\u9fa5]/.test(out)) {
          anyChinese = true;
          translated.push(decodeHtmlEntities(out));
          await sleep(250);
          continue;
        }
        if (out && !/MYMEMORY WARNING/i.test(out) && batch.length <= 90 && batches.length > 1) {
          translated.push(decodeHtmlEntities(out));
          await sleep(200);
          continue;
        }
      } catch (e) {}
    } else {
      console.log(`[Translate:MyMemory] status=${res.status}`);
    }

    failedBatches++;
    if (failedBatches >= 2 || batches.length === 1) return "";
  }
  return anyChinese ? translated.join("\n\n") : "";
}

async function translateTextWithFallback(text) {
  if (!text) return "";

  const geminiRes = await translateWithGemini(text);
  if (geminiRes) {
    engineStats.gemini++;
    return convertCommonSimplifiedChars(geminiRes);
  }

  const groqRes = await translateWithGroq(text);
  if (groqRes) {
    engineStats.groq++;
    return convertCommonSimplifiedChars(groqRes);
  }

  const clients5Res = await translateWithGoogleClients5(text);
  if (clients5Res) {
    engineStats.clients5++;
    translateHealth.fallback.clients5.ok = engineStats.clients5;
    return convertCommonSimplifiedChars(clients5Res);
  }

  const gMobileRes = await translateWithGoogleMobile(text);
  if (gMobileRes) {
    engineStats.gmobile++;
    translateHealth.fallback.gmobile.ok = engineStats.gmobile;
    return convertCommonSimplifiedChars(gMobileRes);
  }

  const myMemoryRes = await translateWithMyMemory(text);
  if (myMemoryRes) {
    engineStats.mymemory++;
    translateHealth.fallback.mymemory.ok = engineStats.mymemory;
    return convertCommonSimplifiedChars(myMemoryRes);
  }

  return text;
}

async function translateForeignArticles(items, previousPayload) {
  initTranslateHealth();
  const prevCache = new Map();
  if (previousPayload && Array.isArray(previousPayload.items)) {
    for (const oldItem of previousPayload.items) {
      if (oldItem.isTranslated &&
          /[\u4e00-\u9fa5]{3,}/.test(oldItem.title || "") &&
          /[\u4e00-\u9fa5]{6,}/.test(oldItem.body || "")) {
        if (oldItem.link) prevCache.set(oldItem.link, oldItem);
        if (oldItem.origTitle) prevCache.set(oldItem.origTitle, oldItem);
      }
    }
  }

  let translatedCount = 0;
  let cachedCount = 0;

  // 將外電依媒體交錯排隊（BBC 與路透社輪流翻譯），避免單一媒體先耗盡免費翻譯額度
  const foreignBuckets = new Map();
  for (const item of items) {
    if (!item.needTranslate) continue;
    const key = item.statGroup || item.sourceName || "other";
    if (!foreignBuckets.has(key)) foreignBuckets.set(key, []);
    foreignBuckets.get(key).push(item);
  }
  const interleavedForeign = [];
  let hasNextForeign = true;
  while (hasNextForeign) {
    hasNextForeign = false;
    for (const queue of foreignBuckets.values()) {
      if (queue.length > 0) {
        interleavedForeign.push(queue.shift());
        hasNextForeign = true;
      }
    }
  }

  translateHealth.totalForeign = interleavedForeign.length;

  const COMBINED_INSTRUCTION =
    `你是專業香港新聞翻譯員。請將以下英文新聞的標題與內文準確翻譯為香港新聞常用的繁體中文書面語，保留內文原本段落換行。${STRICT_TRANSLATE_RULE}請嚴格保留 [[[TITLE]]] 與 [[[BODY]]] 兩個標記並只輸出譯文，切勿加入任何額外說明、註解或思考過程：`;

  const parseCombinedTranslation = (rawOut) => {
    if (!rawOut) return null;
    const m = rawOut.match(/\[\[\[TITLE\]\]\]([\s\S]*?)\[\[\[BODY\]\]\]([\s\S]*)/i);
    if (m) {
      const t = cleanHeadline(convertCommonSimplifiedChars(m[1].replace(/\n+/g, " ").trim()));
      const b = cleanTruncatedTail(stripVideoFallbackNoise(convertCommonSimplifiedChars(m[2].trim())));
      const tCn = (t.match(/[\u4e00-\u9fa5]/g) || []).length;
      const bCn = (b.match(/[\u4e00-\u9fa5]/g) || []).length;
      if (tCn >= 3 && bCn >= 8) return { title: t, body: b };
    }
    return null;
  };

  for (const item of interleavedForeign) {
    item.origTitle = item.origTitle || item.title;

    const cached = prevCache.get(item.link) || prevCache.get(item.origTitle);
    if (cached && cached.title && cached.body && cached.body.length >= 40) {
      item.title = convertCommonSimplifiedChars(cached.title);
      item.body = convertCommonSimplifiedChars(cached.body);
      item.isTranslated = true;
      cachedCount++;
      continue;
    }

    try {
      const needTitleTr = !!(item.title && /[a-zA-Z]{4,}/.test(item.title));
      const needBodyTr = !!(item.body && /[a-zA-Z]{4,}/.test(item.body));
      let pairedDone = false;

      // 單次合併請求（標題＋內文一次過翻譯，API 呼叫量減半以防 429 限流）
      if (needTitleTr && needBodyTr) {
        const combinedInput = `[[[TITLE]]]\n${item.title}\n[[[BODY]]]\n${item.body}`;
        let rawPair = "";
        let pairEngine = "";

        const gemPair = await translateWithGemini(combinedInput, COMBINED_INSTRUCTION);
        if (gemPair) {
          rawPair = gemPair;
          pairEngine = "gemini";
        } else {
          const groqPair = await translateWithGroq(combinedInput, COMBINED_INSTRUCTION);
          if (groqPair) {
            rawPair = groqPair;
            pairEngine = "groq";
          }
        }

        const parsedPair = parseCombinedTranslation(rawPair);
        if (parsedPair) {
          if (pairEngine) engineStats[pairEngine]++;
          item.title = parsedPair.title;
          item.body = parsedPair.body;
          pairedDone = true;
          await sleep(400);
        }
      }

      // 若雙 AI 未能返回合併格式或進入免 Key 備援線，安全回退至原有分段翻譯流程
      if (!pairedDone) {
        if (needTitleTr) {
          const tTitle = await translateTextWithFallback(item.title);
          if (/[\u4e00-\u9fa5]/.test(tTitle)) {
            item.title = cleanHeadline(convertCommonSimplifiedChars(tTitle));
          }
        }
        if (needBodyTr) {
          const tBody = await translateTextWithFallback(item.body);
          if (/[\u4e00-\u9fa5]/.test(tBody)) {
            item.body = cleanTruncatedTail(stripVideoFallbackNoise(convertCommonSimplifiedChars(tBody)));
          }
        }
        await sleep(300);
      }

      const titleCnCount = ((item.title || "").match(/[\u4e00-\u9fa5]/g) || []).length;
      const bodyCnCount = ((item.body || "").match(/[\u4e00-\u9fa5]/g) || []).length;
      if (titleCnCount >= 3 && bodyCnCount >= 8) {
        item.isTranslated = true;
        translatedCount++;
      } else {
        item.isTranslated = false;
      }
    } catch (e) {
      item.isTranslated = false;
    }
  }

  translateHealth.newlyTranslated = translatedCount;
  translateHealth.reusedCache = cachedCount;
  console.log(`[Translate Summary] newly translated=${translatedCount}, reused from cache=${cachedCount}, engines=${JSON.stringify(engineStats)}`);
}

function enforceSourceQuota(items) {
  const sourceCounter = {};
  const catCounter = {};
  const catMaxLimits = { "港聞": 50, "國際": 36, "兩岸": 28, "娛樂": 26, "體育": 26, "財經": 26 };
  const result = [];

  for (const item of items) {
    const cat = item.category;
    const srcKey = cat + "_" + item.sourceName;

    let srcLimit = 8;
    if (cat === "港聞" && (item.sourceName === "有線新聞" || item.sourceName === "Now 新聞" || item.sourceName === "香港01")) {
      srcLimit = 10;
    } else if (item.sourceName.includes("RTHK")) {
      if (cat === "港聞" || cat === "財經") srcLimit = 6;
      else if (cat === "體育") srcLimit = 4;
      else srcLimit = 3;
    } else if (item.sourceName.includes("中央社")) {
      srcLimit = 2;
    } else if (item.sourceName.includes("美聯社") || item.statGroup === "美聯社 AP News") {
      srcLimit = 6;
    }

    const currentSrcCount = sourceCounter[srcKey] || 0;
    const currentCatCount = catCounter[cat] || 0;
    const maxCat = catMaxLimits[cat] || 30;

    if (currentSrcCount < srcLimit && currentCatCount < maxCat) {
      sourceCounter[srcKey] = currentSrcCount + 1;
      catCounter[cat] = currentCatCount + 1;
      result.push(item);
    }
  }
  return result;
}

function selectBalancedPool(items, maxPoolSize) {
  const categories = ["港聞", "國際", "兩岸", "娛樂", "體育", "財經"];
  const catBuckets = {};
  categories.forEach(cat => {
    catBuckets[cat] = items.filter(it => it.category === cat).sort((a, b) => b.timestamp - a.timestamp);
  });

  const goldenCyclePattern = [
    "港聞", "國際", "兩岸", "娛樂", "體育", "財經",
    "港聞", "國際", "港聞",
    "兩岸", "娛樂", "體育", "港聞", "國際", "財經",
    "港聞", "國際", "兩岸", "娛樂", "體育",
    "港聞", "國際", "兩岸", "娛樂", "體育", "財經",
    "港聞"
  ];

  const balanced = [];
  let hasMore = true;
  while (hasMore && balanced.length < maxPoolSize) {
    hasMore = false;
    for (const cat of goldenCyclePattern) {
      if (catBuckets[cat] && catBuckets[cat].length > 0) {
        balanced.push(catBuckets[cat].shift());
        hasMore = true;
        if (balanced.length >= maxPoolSize) break;
      }
    }
  }
  return balanced;
}

function sortItemsByTimeDesc(items) {
  return items.slice().sort((a, b) => {
    if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
    return (b.priority || 5) - (a.priority || 5);
  });
}

function formatMultiParagraphText(rawHtml, titleToStrip, maxParas) {
  if (!rawHtml) return "";
  const paraLimit = maxParas || 7;
  // 若來源將 HTML 標籤或註解做了實體編碼（例如 &lt;div...&gt;、&lt;!--...--&gt;），先解碼再清理，避免原始碼漏出
  let normalized = rawHtml;
  if (/&(?:amp;)?lt;(?:\/?[a-zA-Z]|!--)/.test(normalized)) {
    normalized = decodeHtmlEntities(normalized);
  }
  const stripped = normalized
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/<iframe[^>]*\/?>/gi, "")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
    .replace(/<video[\s\S]*?<\/video>/gi, "")
    .replace(/<figure[\s\S]*?<\/figure>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<\/div>/gi, "\n\n")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "");
  const decoded = decodeHtmlEntities(stripped)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?(?:div|img|a|p|span|br|figure|figcaption|iframe|script|style|source|picture|video|audio|blockquote|table|tr|td|ul|ol|li|section|article|header|footer|aside|strong|em)\b[^>]*>/gi, "");
  const text = stripVideoFallbackNoise(decoded);
  const lines = text.split(/\n+/).map(l => l.trim()).filter(l =>
    l && l.length >= 8 &&
    !l.includes("Comprehensive up-to-date news coverage") &&
    !isBoilerplateParagraph(l) &&
    (!titleToStrip || l !== titleToStrip.trim())
  );
  if (lines.length === 1 && lines[0].length > 130) {
    const sentences = lines[0].split(/(?<=[。！？])\s*/).filter(Boolean);
    const chunkedParagraphs = [];
    let currentPara = "";
    sentences.forEach(s => {
      currentPara += s;
      if (currentPara.length >= 75) { chunkedParagraphs.push(currentPara.trim()); currentPara = ""; }
    });
    if (currentPara.trim()) chunkedParagraphs.push(currentPara.trim());
    return cleanTruncatedTail(chunkedParagraphs.slice(0, paraLimit).join("\n\n"));
  }
  return cleanTruncatedTail(lines.slice(0, paraLimit).join("\n\n"));
}

function extractXmlTag(xml, tag) {
  const regex = new RegExp("<" + tag + "[^>]*>([\\s\\S]*?)<\\/" + tag + ">", "i");
  const match = xml.match(regex);
  return match ? decodeHtmlEntities(match[1].trim().replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, "$1")) : "";
}

function extractAllXmlTags(xml, tag) {
  if (!xml) return "";
  const regex = new RegExp("<" + tag + "[^>]*>([\\s\\S]*?)<\\/" + tag + ">", "gi");
  const results = [];
  let m;
  while ((m = regex.exec(xml)) !== null) {
    const val = decodeHtmlEntities(m[1].trim().replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, "$1")).trim();
    if (val && !results.includes(val)) results.push(val);
  }
  return results.join(" ");
}

function cleanHeadline(title) {
  if (!title) return "";
  return title
    .replace(/\s*\(\d{1,2}:\d{2}\)\s*-\s*\d{8}\s*-\s*[^\s]+.*$/i, "")
    .replace(/\s*[|｜\-—_]\s*(國際|政治|兩岸|社會|娛樂|體育|生活|財經|突發|即時|焦點|熱門|大陸|港聞)\s*[|｜\-—_]\s*(三立新聞網|三立新聞|SETN|自由時報|自由娛樂|自由體育|壹蘋新聞網|香港01|有線新聞|Now\s*新聞|集誌社|獨立媒體|Yahoo奇摩新聞|Yahoo新聞|Yahoo).*$/i, "")
    .replace(/\s*[-|｜_]\s*(信報財經新聞|信報網站|信報|hkej|有線新聞|有線財經|有線寬頻|i-CABLE|Now\s*新聞|Now\s*體育|Now\s*財經|香港01|01娛樂|01體育|01港聞|01財經|am730|商業電台|商台新聞|881903|集誌社|The\s*Collective\s*HK|獨立媒體|獨媒|三立新聞網|三立新聞|SETN\.com|SETN|壹蘋新聞網|壹蘋|壹電視|NextTV|自由時報|自由時報電子報|自由娛樂|自由體育|中央社|CNA|Channel\s*News\s*Asia|BBC\s*News|BBC|Reuters|路透社|Associated\s*Press|AP\s*News|美聯社|AOL\.com|AOL|Yahoo奇摩新聞|Yahoo新聞|Yahoo).*$/i, "")
    .trim();
}

function stripHtmlTags(str) {
  let s = str || "";
  if (/&(?:amp;)?lt;(?:\/?[a-zA-Z]|!--)/.test(s)) {
    s = decodeHtmlEntities(s);
  }
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  s = decodeHtmlEntities(s.replace(/<\/?[a-zA-Z][^>]*>/g, " "));
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<\/?(?:div|img|a|p|span|br|figure|figcaption|iframe|script|style|source|picture|video|audio|blockquote)\b[^>]*>/gi, " ");
  return s.replace(/\s+/g, " ");
}

function decodeHtmlEntities(str) {
  if (!str) return "";
  return str
    .replace(/&nbsp;/gi, " ")
    .replace(/&ensp;|&emsp;|&thinsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&ndash;/gi, "–")
    .replace(/&mdash;/gi, "—")
    .replace(/&hellip;|&#8230;/gi, "…")
    .replace(/&lsquo;/gi, "‘")
    .replace(/&rsquo;/gi, "’")
    .replace(/&ldquo;/gi, "“")
    .replace(/&rdquo;/gi, "”")
    .replace(/&bull;/gi, "•")
    .replace(/&middot;/gi, "·")
    .replace(/&laquo;/gi, "«")
    .replace(/&raquo;/gi, "»")
    .replace(/&copy;/gi, "©")
    .replace(/&reg;/gi, "®")
    .replace(/&trade;/gi, "™")
    .replace(/&times;/gi, "×")
    .replace(/&divide;/gi, "÷")
    .replace(/&plusmn;/gi, "±")
    .replace(/&deg;/gi, "°")
    .replace(/&euro;/gi, "€")
    .replace(/&pound;/gi, "£")
    .replace(/&yen;/gi, "¥")
    .replace(/&cent;/gi, "¢")
    .replace(/&#(\d+);/g, (m, code) => String.fromCharCode(parseInt(code, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (m, code) => String.fromCharCode(parseInt(code, 16)));
}

function normalizeTitleKey(title) {
  return (title || "").replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, "").slice(0, 16).toLowerCase();
}

function isBlacklisted(title, sourceName, link) {
  const checkStr = (title + " " + sourceName + " " + link).toLowerCase();
  return BLACKLIST_KEYWORDS.some(kw => checkStr.includes(kw.toLowerCase()));
}

async function main() {
  const nowMs = Date.now();
  const previousPayload = loadPreviousNews();
  const sources = getNewsSourcesConfig();

  const rawRequests = sources.map(src => ({
    url: ensureSafeUrl(src.url),
    headers: {
      "User-Agent": BROWSER_UA,
      "Accept": "application/rss+xml, application/xml, text/xml, */*",
      "Accept-Language": "zh-HK,zh-TW;q=0.9,zh;q=0.8,en-US;q=0.7"
    }
  }));

  const responses = await fetchBatch(rawRequests, 12, 12000);
  const rawCandidates = [];
  const rawStatsMap = {};

  responses.forEach((res, idx) => {
    const src = sources[idx];
    const statKey = src.statGroup || src.sourceName;
    if (!rawStatsMap[statKey]) {
      rawStatsMap[statKey] = { name: statKey, rawCount: 0, selectedCount: 0, ok: false };
    }
    if (!res || res.status !== 200 || !res.text) return;

    const parsed = parseRssXml(res.text, src, nowMs);
    if (parsed.length > 0) {
      rawStatsMap[statKey].ok = true;
      const isGNewsSource = src.url.includes("news.google.com");
      rawStatsMap[statKey].rawCount += isGNewsSource ? Math.min(parsed.length, 25) : parsed.length;
    }

    let added = 0;
    for (const item of parsed) {
      if (added >= src.maxCount) break;
      if ((nowMs - item.timestamp) > MAX_NEWS_AGE_MS) continue;
      if (isBlacklisted(item.title, item.sourceName, item.link)) continue;
      if (isVideoProgramTitle(item.title)) continue;
      if (!item.needTranslate && !hasEnoughChinese(item.title, "")) continue;
      if (item.category === "體育" && isScoreOnlyHighlightTitle(item.title)) continue;
      item.statGroup = statKey;
      rawCandidates.push(item);
      added++;
    }
  });

  rawCandidates.sort((a, b) => (b.priority !== a.priority) ? b.priority - a.priority : b.timestamp - a.timestamp);

  let candidateItems = deduplicateAcrossMedia(rawCandidates);
  candidateItems = selectBalancedPool(candidateItems, 225);

  await resolveGoogleNewsUrls(candidateItems);
  await enrichArticlesDeepContent(candidateItems, nowMs);

  candidateItems = candidateItems.filter(item => {
    if (item._rejectArticle) return false;
    if ((nowMs - item.timestamp) > MAX_NEWS_AGE_MS) return false;
    if (item.link && item.link.includes("hkej.com") && /\/dailynews\//i.test(item.link)) return false;
    if (item.link && item.link.includes("881903.com") && /(\/program\/|\/my903\/|\/column\/|\/live\/|\/song\/|\/video\/|\/multimedia\/|\/entertainment\/|\/podcast\/|\/highlight\/|\/gallery\/)/i.test(item.link)) return false;
    if (isAm730NonNews(item.title, item.link, item.body)) return false;
    if (item.statGroup === "商業電台" && item.link && item.link.includes("yahoo.com") && !item._verifiedCrhk && !item._rssCrhkHint) return false;
    if (item.statGroup === "路透社 Reuters" && item.link && (item.link.includes("channelnewsasia.com") || item.link.includes("aol.com") || item.link.includes("yahoo.com")) && !item._verifiedWire) return false;
    if (item.statGroup === "美聯社 AP News" && item.link && item.link.includes("aol.com") && !item._verifiedWire) return false;
    item.title = cleanHeadline(item.title);
    item.body = cleanTruncatedTail(stripVideoFallbackNoise(item.body));
    const bodyText = (item.body || "").trim();
    const titleText = (item.title || "").trim();

    if (isAm730NonNews(titleText, item.link, bodyText) || isTheCollectiveNonNews(item.link) || isMalformedHeadline(titleText)) return false;
    if (isVideoProgramTitle(titleText) || isRoutineTrafficBulletin(titleText, bodyText) || isClickbaitListicle(titleText, bodyText) || isPromoOrBilingualNoise(titleText, item.link, bodyText)) return false;
    if (item.needTranslate && isForeignSportsContent(titleText, item.link, bodyText)) return false;
    if (!item.needTranslate && !hasEnoughChinese(titleText, bodyText)) return false;

    item.category = smartCorrectCategory(item._origCategory || item.category, titleText, bodyText, item.xmlCategory || "", item.sourceName);
    item.sourceName = normalizeDisplaySourceName(item.sourceName, item.category);

    const isBreaking = isBreakingOrMajorNews(titleText, bodyText);
    const isForeign = !!item.needTranslate;

    if (bodyText && isSystemErrorNoise(bodyText)) {
      if (isBreaking && item.category !== "娛樂" && item.category !== "體育" && !isSportsContent(titleText, bodyText)) {
        item.body = "【突發快訊】" + titleText + "（點擊下方按鈕前往原網站查看最新現場情況及完整報道）";
        return true;
      }
      return false;
    }

    if (item.category === "體育" && isScoreOnlyHighlightTitle(titleText) && bodyText.length < 45) return false;
    if (item.sourceName.includes("有線") && bodyText.length < 15 && !isBreaking) return false;

    const isSameAsTitle = !bodyText || bodyText === titleText || normalizeTitleKey(bodyText) === normalizeTitleKey(titleText);
    if (isSameAsTitle || bodyText.length < 18) {
      if (isBreaking && item.category !== "娛樂" && item.category !== "體育" && !isSportsContent(titleText, bodyText)) {
        item.body = "【突發快訊】" + titleText + "（點擊下方按鈕前往原網站查看最新現場情況及更新報道）";
        return true;
      }
      return false;
    }
    return true;
  });

  candidateItems = enforceSourceQuota(candidateItems);

  if (previousPayload && previousPayload.items && previousPayload.items.length > 0) {
    const prevStatsMap = {};
    if (previousPayload.sourceStats) {
      previousPayload.sourceStats.forEach(st => { prevStatsMap[st.name] = st; });
    }

    Object.keys(rawStatsMap).forEach(statKey => {
      const currentMediaItems = candidateItems.filter(it => (it.statGroup || it.sourceName) === statKey);
      if (currentMediaItems.length === 0) {
        const cachedForMedia = previousPayload.items.filter(it =>
          (it.statGroup === statKey || it.sourceName.includes(statKey.split(" ")[0])) &&
          it.timestamp && (nowMs - it.timestamp) <= MAX_NEWS_AGE_MS &&
          !(it.statGroup === "商業電台" && it.link && it.link.includes("yahoo.com") && !it._verifiedCrhk && !it._rssCrhkHint) &&
          !isAm730NonNews(it.title, it.link, it.body) &&
          !isTheCollectiveNonNews(it.link) &&
          !isMalformedHeadline(it.title) &&
          !(isRetrospectiveTitle(it.title) && /^【突發快訊】/.test((it.body || "").trim())) &&
          !isVideoProgramTitle(it.title) &&
          !isRoutineTrafficBulletin(it.title, it.body) &&
          !(it.needTranslate && (isForeignSportsContent(it.origTitle || it.title, it.link, "") || isSportsContent(it.title, it.body))) &&
          !isPromoOrBilingualNoise(it.title, it.link, it.body) &&
          it.body && !isSystemErrorNoise(it.body) &&
          it.body.trim() !== it.title.trim() &&
          (it.needTranslate || hasEnoughChinese(it.title, it.body)) &&
          findCrossMediaDuplicate(it, candidateItems, true) === -1
        );
        if (cachedForMedia.length > 0) {
          const toRestore = cachedForMedia.slice(0, 4);
          toRestore.forEach(rit => {
            rit.title = cleanHeadline(rit.title);
            rit.body = cleanTruncatedTail(stripVideoFallbackNoise(rit.body));
            rit.statGroup = statKey;
            rit.category = smartCorrectCategory(rit.category, rit.title, rit.body, rit.xmlCategory || "", rit.sourceName);
            rit.sourceName = normalizeDisplaySourceName(rit.sourceName, rit.category);
            candidateItems.push(rit);
          });
          rawStatsMap[statKey].ok = true;
          if (rawStatsMap[statKey].rawCount === 0) {
            const prevRaw = (prevStatsMap[statKey] && prevStatsMap[statKey].rawCount) ? prevStatsMap[statKey].rawCount : toRestore.length;
            rawStatsMap[statKey].rawCount = Math.min(prevRaw, 25);
          }
        }
      }
    });

    ["港聞", "國際", "兩岸", "娛樂", "體育", "財經"].forEach(cat => {
      if (candidateItems.filter(it => it.category === cat).length < 3) {
        const prevCatItems = previousPayload.items.filter(it =>
          it.category === cat &&
          rawStatsMap[it.statGroup || it.sourceName] &&
          it.timestamp && (nowMs - it.timestamp) <= MAX_NEWS_AGE_MS &&
          !isVideoProgramTitle(it.title) &&
          !isRoutineTrafficBulletin(it.title, it.body) &&
          !(it.needTranslate && (isForeignSportsContent(it.origTitle || it.title, it.link, "") || isSportsContent(it.title, it.body))) &&
          it.body && !isSystemErrorNoise(it.body) &&
          it.body.trim() !== it.title.trim() &&
          (it.needTranslate || hasEnoughChinese(it.title, it.body)) &&
          findCrossMediaDuplicate(it, candidateItems, false) === -1
        );
        prevCatItems.slice(0, 5).forEach(pit => {
          pit.body = cleanTruncatedTail(stripVideoFallbackNoise(pit.body));
          candidateItems.push(pit);
        });
      }
    });
  }

 await translateForeignArticles(candidateItems, previousPayload);

  // 新舊合併：保留 60 小時內未過期的舊新聞（自動去重、不重複翻譯）
  if (previousPayload && Array.isArray(previousPayload.items)) {
    const existingLinks = new Set(candidateItems.map(it => it.link).filter(Boolean));
    const existingOrigTitles = new Set(candidateItems.map(it => it.origTitle).filter(Boolean));

    for (const oldItem of previousPayload.items) {
      if (!oldItem.timestamp || (nowMs - oldItem.timestamp) > MAX_NEWS_AGE_MS) continue;
      if (oldItem.link && existingLinks.has(oldItem.link)) continue;
      if (oldItem.origTitle && existingOrigTitles.has(oldItem.origTitle)) continue;
      if (oldItem.link && oldItem.link.includes("hkej.com") && /\/dailynews\//i.test(oldItem.link)) continue;
      if (oldItem.link && oldItem.link.includes("881903.com") && /(\/program\/|\/my903\/|\/column\/|\/live\/|\/song\/|\/video\/|\/multimedia\/|\/entertainment\/|\/podcast\/|\/highlight\/|\/gallery\/)/i.test(oldItem.link)) continue;
      if (isAm730NonNews(oldItem.title, oldItem.link, oldItem.body) || isTheCollectiveNonNews(oldItem.link) || isMalformedHeadline(oldItem.title)) continue;
      if (oldItem.statGroup === "商業電台" && oldItem.link && oldItem.link.includes("yahoo.com") && !oldItem._verifiedCrhk && !oldItem._rssCrhkHint) continue;
      oldItem.body = cleanTruncatedTail(stripVideoFallbackNoise(oldItem.body || ""));
      if (isRetrospectiveTitle(oldItem.title) && /^【突發快訊】/.test(oldItem.body.trim())) continue;
      if (isVideoProgramTitle(oldItem.title) || isRoutineTrafficBulletin(oldItem.title, oldItem.body) || isClickbaitListicle(oldItem.title, oldItem.body) || isPromoOrBilingualNoise(oldItem.title, oldItem.link, oldItem.body)) continue;
      if (oldItem.needTranslate && (isForeignSportsContent(oldItem.origTitle || oldItem.title, oldItem.link, "") || isSportsContent(oldItem.title, oldItem.body))) continue;
      if (!oldItem.body || oldItem.body.trim().length < 18 || isSystemErrorNoise(oldItem.body)) continue;
      oldItem.category = smartCorrectCategory(oldItem._origCategory || oldItem.category, oldItem.title, oldItem.body, oldItem.xmlCategory || "", oldItem.sourceName);
      if (oldItem.body.trim() === (oldItem.title || "").trim()) continue;
      if (oldItem.needTranslate) {
        const oldTitleCn = ((oldItem.title || "").match(/[\u4e00-\u9fa5]/g) || []).length;
        const oldBodyCn = ((oldItem.body || "").match(/[\u4e00-\u9fa5]/g) || []).length;
        if (!oldItem.isTranslated || oldTitleCn < 3 || oldBodyCn < 8) continue;
      } else if (!hasEnoughChinese(oldItem.title, oldItem.body)) {
        continue;
      }
      if (findCrossMediaDuplicate(oldItem, candidateItems, false) !== -1) continue;

      candidateItems.push(oldItem);
      if (oldItem.link) existingLinks.add(oldItem.link);
      if (oldItem.origTitle) existingOrigTitles.add(oldItem.origTitle);
    }
  }

  markBreakingNewsItems(candidateItems, nowMs);

  // 依時間由新至舊排序，並控制各分類上限（防止單一分類霸佔全部 250 個名額）
  const SIMPLIFIED_CHAR_RE = /[这个们为发对说会过还来时实经进报导显计应机车运铁飞医学党国际贸银产业员资务环气赛选视网软数据电频图标圣诞历缤点岁览节码领专属欢关键动态辆广场现样觉认识问题边丽华东亚联总统议厅馆买卖钱亿万]/g;
  const isSimplifiedArticle = (title, body) => {
    const tHits = ((title || "").match(SIMPLIFIED_CHAR_RE) || []).length;
    if (tHits >= 2) return true;
    const allHits = (((title || "") + " " + (body || "")).match(SIMPLIFIED_CHAR_RE) || []).length;
    return allHits >= 4;
  };

  // 分類歸位（體育／娛樂／財經）＋ 棒球／樓市／加密貨幣限額 ＋ 同主體防洗版
  const SPORTS_BODY_RE = /【\s*Now\s*Sports\s*】/i;
  const SPORTS_TITLE_RE = /英超|歐聯|歐霸|西甲|意甲|德甲|法甲|港超|世界盃|NBA|NBL|CBA|壁球|網球|羽毛球|桌球|劍擊|七欖|馬拉松|大滿貫|\bF1\b|一級方程式|曼聯|曼城|阿仙奴|利物浦|車路士|熱刺|巴塞|皇馬|愛華頓|金州勇士|湖人|七六人|76人|灰熊|火箭|塞爾提克|塞爾特人|公鹿|金塊|快艇|獨行俠|熱火|尼克|紐約人|公牛|雷霆|灰狼|木狼|騎士|溜馬|魔術|老鷹|馬刺|國王|鵜鶘|爵士|拓荒者|巫師|活塞|黃蜂|暴龍|速龍|籃網|詹皇|詹姆斯|杜蘭特|柯瑞|居里|大谷翔平|香港金牛|稱王封后|衛冕首擊/i;
  const SPORTS_URL_RE = /(?:^|\/\/)sports\.|\/sports(\/|$|\?)|即時體育|\/體育\//i;

  const ENT_BODY_RE = /【\s*Viu\s*】|參選港姐|加入TVB|無綫電視|年度人氣歌手|突破藝人|人氣海外藝人|叱咤樂壇(?:我最喜愛|流行榜頒獎典禮)|我最喜愛的(?:歌曲|男歌手|女歌手|組合)|十大中文金曲|勁歌金曲|Chill\s*Club\s*推介榜年度推介/i;
  const ENT_TITLE_RE = /港姐|香港小姐|TVB|ViuTV|視帝|視后|影帝|影后|歌王|歌后|演唱會|金像獎|金馬獎|金曲獎|樂壇頒獎禮|叱咤(?:樂壇|頒獎|我最喜愛|十強|10強|五強|5強)|我最喜愛(?:的)?(?:歌曲|男歌手|女歌手|組合)|人氣歌手|突破藝人|人氣海外藝人|韓團|女團|男團|離巢|拍劇|MIRROR|COLLAR|BLACKPINK|BTS|EXO|i-dle/i;
  const ENT_URL_RE = /即時娛樂|\/01TV\/|\/01娛樂\/|\/娛樂新聞\/|\/娛樂\/|\/電影\/|\/電視\/|\/韓迷\/|\/眾樂迷\/|\/entertainment\/|\/showbiz\//i;

  const TW_SRC_RE = /(三立|壹蘋|壹電視|自由|中央社)/;
  const BASEBALL_RE = /MLB|大聯盟|職棒|中職|日職|韓職|棒球|大谷翔平|道奇|洋基|紅襪|費城人|全壘打|投手|打擊率|WBC/i;
  const PROPERTY_RE = /樓市|樓價|新盤|二手樓|蝕讓|筍盤|價單|屋苑|呎價|實呎|實用面積|方呎|睇樓|地產代理|豪宅|銀主盤|撻訂|私樓|轉手|持貨|獲承接|議價後以|連租約|上車盤|第一城|太古城|美孚新邨|康怡花園|嘉湖山莊|日出康城|黃埔花園|海怡半島|中原地產|美聯物業|利嘉閣|香港置業/i;
  const CRYPTO_RE = /比特幣|Bitcoin|\bBTC\b|以太幣|以太坊|\bETH\b|加密貨幣|虛擬貨幣|穩定幣|狗狗幣|幣安|Binance|Coinbase/i;
  const EXTREME_WEATHER_RE = /(?:八號烈風|八號風球|九號烈風|九號風球|十號颶風|十號風球|黑雨|黑色暴雨|紅雨|紅色暴雨|極端情況|海嘯警報|超強颱風|強颱風|山泥傾瀉警告)/;
  const ROUTINE_WEATHER_RE = /(?:天文台|氣溫|最低溫|最高溫|天氣報告|天氣提示|特別天氣提示|寒冷天氣|酷熱天氣|強烈季候風|冬季季候風|東北季候風|冷鋒|雷暴警告|黃雨|黃色暴雨|一號戒備|一號風球|三號強風|三號風球|入冬最冷|入冬以來最低|霜凍警告|結霜|乾燥警告|轉涼|轉冷|降溫|急凍|保暖|(?:降至|跌至|低見|急跌至|回升至|高達)\s*(?:約)?\d{1,2}(?:\.\d)?\s*度)/;
  const GENERIC_PREFIX_RE = /^(香港|本港|全港|內地|中國|大陸|台灣|日本|美國|英國|法國|德國|南韓|韓國|北韓|俄羅|俄烏|烏克|以色|伊朗|加沙|澳大|加拿|歐盟|聯合|警方|警務|政府|特區|特首|立法|行政|財政|海關|消防|入境|醫管|港鐵|九巴|城巴|天文|消委|廉署|金管|證監|機管|房委|教局|大埔|沙田|元朗|屯門|荃灣|葵青|旺角|油麻|尖沙|深水|觀塘|將軍|西貢|中環|金鐘|灣仔|銅鑼|北角|柴灣|九龍|新界|離島|機場|啟德|西九|紅磡|最新|突發|即時|快訊|現場|直擊|獨家|專訪|研究|調查|報告|男子|女子|男童|女童|老翁|老婦|司機|市民|網民|學生|醫生|議員|局長|司長|旅客|港人|港股|美股|新股|恒指|金價|樓市)/;

  const fixCategory = (it) => {
    const c = it.category || "港聞";
    const title = it.title || "";
    const body = it.body || "";
    const srcName = it.sourceName || it.statGroup || "";
    const isTw = TW_SRC_RE.test(srcName);
    let decodedUrl = "";
    try { decodedUrl = decodeURIComponent(it.url || it.link || ""); } catch { decodedUrl = it.url || it.link || ""; }

    if (SPORTS_BODY_RE.test(body) || SPORTS_TITLE_RE.test(title) || SPORTS_URL_RE.test(decodedUrl) || srcName === "自由體育" || srcName === "RTHK體育") {
      return "體育";
    }
    if (c !== "體育" && (ENT_BODY_RE.test(body) || ENT_TITLE_RE.test(title) || ENT_URL_RE.test(decodedUrl))) {
      return "娛樂";
    }
    if (!isTw && c !== "體育" && c !== "娛樂") {
      if (isFinanceContent(title, body)) return "財經";
      if (srcName === "RTHK財經" && !/(天氣|火警|選舉|車禍|墮樓|謀殺)/.test(title)) return "財經";
    }
    if (c === "財經") {
      if (/(台灣|台北|新北|高雄|賴清德|蔣萬安|國民黨|民進黨|國台辦|神舟|空間站|中國|北京|澳門)/.test(title)) return "兩岸";
      if (/(以色列|內塔尼亞胡|美國|美軍|特朗普|伊朗|霍爾木茲|中東|加沙|烏克蘭|俄羅斯|英國|法國|德國|歐洲|歐盟|北約|日本|南韓|韓國|北韓|巴基斯坦|印度|澳洲|加拿大|紐西蘭|新西蘭|新加坡)/.test(title)) return "國際";
      return "港聞";
    }
    return c;
  };

  const getSubjectPrefix = (title) => {
    const clean = (title || "")
      .replace(/^[\s「『【\[（(《〈]+/, "")
      .replace(/^(現場實況|現場直擊|最新|突發|即時|獨家|專訪|快訊|有片|多圖|圖輯|專題)[：:｜|\s]+/, "");
    const m = clean.match(/^[\u4e00-\u9fff]{2}/);
    if (!m || GENERIC_PREFIX_RE.test(m[0])) return "";
    return m[0];
  };

  const sortedAll = sortItemsByTimeDesc(candidateItems);
  const finalCatLimits = { "港聞": 85, "國際": 55, "兩岸": 45, "娛樂": 35, "體育": 35, "財經": 30 };
  // 全站統一「雙上限 ＋ 淡市自動補位」（只作用於最終截龍，完全不影響前段新稿發佈速度）
  const FINAL_MEDIA_TOTAL_CAP = 55;
  const FINAL_MEDIA_CAT_CAPS = { "港聞": 28, "國際": 18, "兩岸": 18, "娛樂": 18, "體育": 18, "財經": 12 };

  const eligibleEntries = [];
  for (const it of sortedAll) {
    if (it.needTranslate && it.isTranslated) {
      it.title = convertCommonSimplifiedChars(it.title || "");
      it.body = convertCommonSimplifiedChars(it.body || "");
    } else if (isSimplifiedArticle(it.title, it.body)) {
      continue;
    }
    it.body = cleanTruncatedTail(stripVideoFallbackNoise(it.body || ""));
    if (!it.body || it.body.trim().length < 18 || isSystemErrorNoise(it.body)) continue;
    if (isVideoProgramTitle(it.title) || isRoutineTrafficBulletin(it.title, it.body) || isPromoOrBilingualNoise(it.title, it.link, it.body)) continue;
    if (it.needTranslate) {
      if (isForeignSportsContent(it.origTitle || it.title, it.link, "") || isSportsContent(it.title, it.body)) continue;
      const tCn = ((it.title || "").match(/[\u4e00-\u9fa5]/g) || []).length;
      const bCn = ((it.body || "").match(/[\u4e00-\u9fa5]/g) || []).length;
      if (!it.isTranslated || tCn < 3 || bCn < 8) continue;
    } else if (!hasEnoughChinese(it.title, it.body)) {
      continue;
    }

    const c = fixCategory(it);
    // 信報專線只留真正財經稿，非財經稿直接過濾免混入港聞／國際
    if ((it.statGroup === "信報財經新聞" || it.sourceName === "信報財經新聞") && c !== "財經") continue;

    const titleBody = (it.title || "") + " " + (it.body || "");
    const isBaseball = c === "體育" && BASEBALL_RE.test(titleBody);
    const isProperty = c === "財經" && PROPERTY_RE.test(titleBody);
    const isCrypto = c === "財經" && CRYPTO_RE.test(titleBody);
    const isRoutineWeather = c === "港聞" && ROUTINE_WEATHER_RE.test(it.title || "") && !EXTREME_WEATHER_RE.test(titleBody);
    const prefix = getSubjectPrefix(it.title);
    const subKey = prefix ? (c === "娛樂" ? `ENT:${prefix}` : `${it.sourceName || ""}:${prefix}`) : "";
    const subLimit = c === "娛樂" ? 1 : 2;
    const mediaKey = it.statGroup || it.sourceName;

    eligibleEntries.push({ it, c, isBaseball, isProperty, isCrypto, isRoutineWeather, subKey, subLimit, mediaKey });
  }

  const finalCatCount = {};
  const mediaTotalCount = {};
  const mediaCatCount = {};
  const subjectCount = {};
  let baseballCount = 0;
  let propertyCount = 0;
  let cryptoCount = 0;
  let routineWeatherCount = 0;
  const deferredForQuietHours = [];
  let finalItems = [];

  // 第一輪：套用全站統一雙上限（防單一媒體洗版及出現 2.0）
  for (const entry of eligibleEntries) {
    const { it, c, isBaseball, isProperty, isCrypto, isRoutineWeather, subKey, subLimit, mediaKey } = entry;
    if (isBaseball && baseballCount >= 2) continue;
    if (isProperty && propertyCount >= 3) continue;
    if (isCrypto && cryptoCount >= 2) continue;
    if (isRoutineWeather && routineWeatherCount >= 2) continue;
    if (subKey && (subjectCount[subKey] || 0) >= subLimit) continue;

    const catLimit = finalCatLimits[c] || 40;
    if ((finalCatCount[c] || 0) >= catLimit) continue;

    const mediaCatKey = `${mediaKey}__${c}`;
    const mediaCatLimit = FINAL_MEDIA_CAT_CAPS[c] || 18;
    if ((mediaTotalCount[mediaKey] || 0) >= FINAL_MEDIA_TOTAL_CAP || (mediaCatCount[mediaCatKey] || 0) >= mediaCatLimit) {
      deferredForQuietHours.push(entry);
      continue;
    }

    it.category = c;
    it.sourceName = normalizeDisplaySourceName(it.sourceName, c);
    finalCatCount[c] = (finalCatCount[c] || 0) + 1;
    mediaTotalCount[mediaKey] = (mediaTotalCount[mediaKey] || 0) + 1;
    mediaCatCount[mediaCatKey] = (mediaCatCount[mediaCatKey] || 0) + 1;
    if (isBaseball) baseballCount++;
    if (isProperty) propertyCount++;
    if (isCrypto) cryptoCount++;
    if (isRoutineWeather) routineWeatherCount++;
    if (subKey) subjectCount[subKey] = (subjectCount[subKey] || 0) + 1;
    finalItems.push(it);
    if (finalItems.length >= MAX_TOTAL_NEWS) break;
  }

  // 第二輪（淡市自動補位）：若深夜或假日尚有分類未滿 280 則，自動放寬媒體上限補齊
  if (finalItems.length < MAX_TOTAL_NEWS && deferredForQuietHours.length > 0) {
    for (const entry of deferredForQuietHours) {
      const { it, c, isBaseball, isProperty, isCrypto, isRoutineWeather, subKey, subLimit } = entry;
      if (isBaseball && baseballCount >= 2) continue;
      if (isProperty && propertyCount >= 3) continue;
      if (isCrypto && cryptoCount >= 2) continue;
      if (isRoutineWeather && routineWeatherCount >= 2) continue;
      if (subKey && (subjectCount[subKey] || 0) >= subLimit) continue;

      const catLimit = finalCatLimits[c] || 40;
      if ((finalCatCount[c] || 0) >= catLimit) continue;

      it.category = c;
      it.sourceName = normalizeDisplaySourceName(it.sourceName, c);
      finalCatCount[c] = (finalCatCount[c] || 0) + 1;
      if (isBaseball) baseballCount++;
      if (isProperty) propertyCount++;
      if (isCrypto) cryptoCount++;
      if (isRoutineWeather) routineWeatherCount++;
      if (subKey) subjectCount[subKey] = (subjectCount[subKey] || 0) + 1;
      finalItems.push(it);
      if (finalItems.length >= MAX_TOTAL_NEWS) break;
    }
    finalItems = sortItemsByTimeDesc(finalItems);
  }
  finalItems.forEach(it => {
    const k = it.statGroup || it.sourceName;
    if (rawStatsMap[k]) {
      rawStatsMap[k].selectedCount++;
      rawStatsMap[k].ok = true;
      if (rawStatsMap[k].rawCount < rawStatsMap[k].selectedCount) {
        rawStatsMap[k].rawCount = rawStatsMap[k].selectedCount;
      }
    }
  });

  const payload = {
    version: APP_VERSION,
    updatedAt: formatHkShort(nowMs),
    fullUpdatedAt: formatHkFull(nowMs),
    translateStats: buildTranslateStatsPayload(),
    sourceStats: Object.keys(rawStatsMap).map(k => rawStatsMap[k]),
    items: finalItems
  };

  if (finalItems.length < 10 && previousPayload && previousPayload.items && previousPayload.items.length > 0) {
    fs.writeFileSync("news.json", JSON.stringify(previousPayload), "utf8");
    console.log("Fallback to previous news.json");
  } else {
    fs.writeFileSync("news.json", JSON.stringify(payload), "utf8");
    console.log(`Saved ${finalItems.length} articles at ${payload.fullUpdatedAt}`);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
