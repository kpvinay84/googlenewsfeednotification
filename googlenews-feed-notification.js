import "dotenv/config"; // 👈 MUST BE ON LINE 1 (For ES Modules)
// Import DOMParser for Node.js (will be installed via npm)
// npm install --save-dev github-actionlint
import { DOMParser } from "xmldom";
import fs from 'node:fs';
import { gotScraping } from 'got-scraping';

(async () => {
  const triggerType = process.env.RUN_TRIGGER;
  const cronExpression = process.env.SCHEDULE_CRON;
  const dispatchAction = process.env.DISPATCH_ACTION;
  const NTFY_URL = process.env.NTFY_URL;

  // 📺 Add all your YouTube channel RSS feed URLs here
  const NEWS_FEEDS = [
    /* {"feedname":"bengaluru geo","url":"https://news.google.com/rss/headlines/section/geo/Bengaluru?hl=en-IN&gl=IN&ceid=IN:en"}, */
    {
      feedname: "bengaluru news search 1d",
      feedtitle: "Google News",
      url: "https://news.google.com/rss/search?q=Bengaluru+-facebook+-instagram+-bookmyshow+-jobs+-careers+-hiring+-openings+-recruitment+-real+-estate+-property+-apartment+-housing+-zigwheels+-site:x.com+-site:higher.gs.com+-site:skybet.com+-olx.in+when:1d&hl=en-IN&gl=IN&ceid=IN:en",
    },
    {
      feedname: "The Ken news",
      feedtitle: "THE KEN",
      url: "https://the-ken.com/feed/",
      headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept': 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        }
    }
  ];


  // Helper function to pause execution
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Status codes that will not succeed on a retry
  const NON_RETRYABLE_STATUSES = [400, 401, 403, 404, 410, 422];

  const timeoutMs = 30000 // 30-second timeout per attempt

  // Helper function to fetch with retries (1 initial try + 2 retries)
  async function fetchWithRetry(url, feedName, maxRetries = 3, delayMs = 40000,headers = {}) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {

        /*
        const response = await fetch(url, {
          signal: AbortSignal.timeout(timeoutMs),
          headers:headers
        });
        */


        
        const response = await gotScraping({
          url: url,
          timeout: { request: timeoutMs },
          throwHttpErrors: false, // Prevents gotScraping from throwing before your check runs
        });

        const isOk = response.statusCode >= 200 && response.statusCode < 300;

        if (!isOk) {
          console.log(`HTTP Error: ${response.statusCode}`);
          const error = new Error(`HTTP Error: ${response.statusCode}`);
          
          if (NON_RETRYABLE_STATUSES.includes(response.statusCode)) {
            error.noRetry = true;
          }
          throw error;
        }

        // Add a fetch-compatible .text() method so callers don't need to change
        response.text = async () => response.body;

        
       

        /*    
        if (!response.ok) {
          console.log(`HTTP Error: ${response.status}`);
          const error = new Error(`HTTP Error: ${response.status}`);
          // Flag permanent 4xx errors so the catch block skips retrying
          if (NON_RETRYABLE_STATUSES.includes(response.status)) {
            error.noRetry = true;
          }
          throw error;
          
          throw new Error(`HTTP Error: ${response.status}`);
        }
        */
        



        return  {response, attempt};

      } catch (error) {

        console.error(`catch Error:`, error);
        // Make timeout errors easier to read in your logs
        if (error.name === 'TimeoutError') {
          error.message = `Request timed out after ${timeoutMs / 1000}s`;
        }

        
        if ( error.noRetry ||  attempt === maxRetries) {
          // Out of retries; pass the error up to your main catch block
          throw error;
        }
        console.log(
          `⚠️ Attempt ${attempt} failed for ${feedName} (${error.message}). Retrying in ${delayMs / 1000}s...`
        );
        await sleep(delayMs);
      }
    }
  }




  let totalSentCount = 0;
  console.log(triggerType);
  // Loop through each channel feed URL
  let errorFree = true,exitCode = 0,errorType = 'UNKNOWN';
  for (const feed of NEWS_FEEDS) {
    try {
      
      /*const response = await fetch(feed.url);
      if (!response.ok) throw new Error(`HTTP Error: ${response.status}`);*/

      const { response, attempt } = await fetchWithRetry(feed.url, feed.feedname, 3, 40000,feed.headers);


      const rawText = await response.text();
      console.log("✅ Feed retrieved! Parsing item blocks...");

      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(rawText, "text/xml");

      if (feed.feedtitle == "Google News") {
        const itemsArray = Array.from(xmlDoc.getElementsByTagName("item")).map(
          (item) => {
            return {
              title: item.getElementsByTagName("title")[0]?.textContent || "",
              link: item.getElementsByTagName("link")[0]?.textContent || "",
              guid: item.getElementsByTagName("guid")[0]?.textContent || "",
              pubDate: item.getElementsByTagName("pubDate")[0]?.textContent || "",
              description: item.getElementsByTagName("description")[0]?.textContent || "",
              source: item.getElementsByTagName("source")[0]?.textContent || "",
            };
          },
        );

        // Take the top 10 latest feeds from this list and reverse it so that in the latest ntfy the latest comes on top
        itemsArray.sort((a, b) => {
          return new Date(b.pubDate) - new Date(a.pubDate);
        });
        var totalEntires = 10;
        const entries = itemsArray.slice(0, totalEntires);
        let entriesLength = entries.length; // 

        let contentList = [],
          contentBatch = `|||||||||||||| Attempt ${attempt} ||||||||||||||||||`; // 5 feeds in one ntfy post
        let feedIndex = 0;
        for (const entry of entries) {
          // 1. link href
          let notifIndex = ++feedIndex; // it should go in reverse so that in ntfy the top most notif has the first index

          //const linkElement = entry.getElementsByTagName("link")[0];
          //const linkHref = linkElement ? linkElement.textContent : "";;

          const linkHref = entry.link;

          // 2. published date
          //const publishedElement = entry.getElementsByTagName("pubDate")[0];
          //const published = publishedElement ? publishedElement.textContent : "";
          const published = entry.pubDate;

          // 3. title
          //const titleElement = entry.getElementsByTagName("title")[0];
          //const title = titleElement ? titleElement.textContent : "";
          const title = entry.title;

          // 4. media:thumbnail
          //const thumbnailElement = entry.getElementsByTagName("media:thumbnail")[0];
          //const mediaThumbnail = thumbnailElement ? thumbnailElement.getAttribute("url") : "";

          // 5. media:description
          //const descriptionElement = entry.getElementsByTagName("description")[0];
          //const description = descriptionElement ? descriptionElement.textContent : "";
          const description = entry.description;

          //const sourceElement = entry.getElementsByTagName("source")[0];
          //const source = sourceElement ? sourceElement.textContent : "";
          const source = entry.source;

          const bodyTextFull = `📅 ${notifIndex}. Uploaded: ${new Date(published).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}\n\n📝 Title:\n${title}\n\n📖 Source:\u00A0\ ${source}\n\n 🔗 Click here:\n${linkHref}\n\n `;
          console.log("Feed Log Start");
          console.log(bodyTextFull)
          console.log("Feed Log End");
          //const shortLink = await shortenUrl(linkHref);
          let bodyText = "";
          if (/^[A-Za-z0-9\s\p{P}\p{S}]*$/u.test(title)) {   /* only English titles as encodeURIComponent will give large characters */
            const googleSearchLink = `https://www.google.com/search?q=${encodeURIComponent(title)}`;
            bodyText = `\n **${notifIndex}.** ${source} - ${new Date(published).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" })}\n ${title}   [ | link | ](${googleSearchLink})\n`;
          }else{
            bodyText = `\n **${notifIndex}.** ${source} - ${new Date(published).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" })}\n ${title} \n`;
          }
          contentBatch += bodyText;

          if (feedIndex % 5 == 0) {
            contentList.push(contentBatch);
            contentBatch = "";
          } else if (entries.length == feedIndex) {
            contentList.push(contentBatch);
          }
        }
        //console.log(" contentList ",...contentList);
        if (contentList.length) {
          let contentListReverse = contentList.reverse(); // so that the numbering in ntfy page is correct
          for (const contentBatch of contentListReverse) {
            //console.log(contentBatch)
            await sendNTFY(feed.feedtitle, undefined, contentBatch);
          }
        }
      } else if (feed.feedtitle == "THE KEN") {
        console.log("Inside THE KEN");

        let now = new Date();
        let presentTime = parseInt(now.toLocaleString("en-US", { timeZone: "Asia/Kolkata",hour: "2-digit",hour12: false}),10);
        // Uses a strict 24-hour cycle (0 to 23)
        let targetTime = 8; // 8AM
        if(presentTime > targetTime){
          return;
        }

        const itemsArray = Array.from(xmlDoc.getElementsByTagName("item")).map(
          (item) => {
            return {
              title: item.getElementsByTagName("title")[0]?.textContent || "",
              link: item.getElementsByTagName("link")[0]?.textContent || "",
              pubDate: item.getElementsByTagName("pubDate")[0]?.textContent || "",
            };
          },
        );

        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);
        const yesterdayString = yesterday.toLocaleDateString("en-IN", {
          timeZone: "Asia/Kolkata",
        });
        const todaysItems = itemsArray.filter((item) => {
          const itemDateString = new Date(item.pubDate).toLocaleDateString(
            "en-IN",  { timeZone: "Asia/Kolkata" },
          );
          return itemDateString === yesterdayString;
        });
        let feedIndex = 0;
        for (const item of todaysItems) {
          let feedContent = `\n **${todaysItems.length - feedIndex++}.** ${feed.feedtitle} - ${new Date(item.pubDate).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}\n ${item.title}   [ | link | ](${item.link})\n`;
          //console.log(feedContent);
          await sendNTFY(feed.feedtitle, undefined, feedContent);
        }
      } 


    } catch (error) {
      console.error(`❌ Failed to process feed ${feed.feedname}:`, error.stack);
      exitCode = 1;
      if (error.message && error.message.includes('503')) {
        console.error(`::error::Server is temporarily down (503)...`);
        exitCode = 53;
        errorType = '503';
      }else  if (error.message && error.message.includes('429')) {
        console.error(`::error::Server is making too many requests (429)...`);
        exitCode = 49;
        errorType = '429';
      }
      else  if (error.message && error.message.includes('403')) {
        console.error(`::error::Server is throwing 403 (Forbidden)...`);
        exitCode = 43;
        errorType = '403';
        if(feed.feedname == "The Ken news"){
           exitCode = 99;
        }
      }

      if (process.env.GITHUB_OUTPUT) {
        fs.appendFileSync(process.env.GITHUB_OUTPUT, `error_type=${errorType}\n`);
      }

      errorFree = false;
    }
    if(!errorFree){
       process.exit(exitCode); 
    }

  }
  async function shortenUrl(longUrl) {
    try {
      // Encode the long URL to safely pass it as a query parameter
      const apiUrl = `https://tinyurl.com/api-create.php?url=${encodeURIComponent(longUrl)}`;

      const response = await fetch(apiUrl);

      if (!response.ok) {
        console.error(`HTTP error! Status: ${response.status}`);
      }

      const shortUrl = await response.text();
      return shortUrl;
    } catch (error) {
      console.error("Error shortening URL:", error.stack);
      return ""; // Fallback to original URL on failure
    }
  }

  async function sendNTFY(title, mediaThumbnail, body) {
    console.log("Inside sendNTFY");
    return false;

    const payloadSize = Buffer.byteLength(body, "utf8");
    //const payloadSizeJS = new TextEncoder().encode(body).length OR new Blob([body]).size;; 
    console.log(`Current body size: ${payloadSize} bytes`);
    console.log(body);
    const runUrl = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
    console.log(runUrl);
    let ntfyHeaders = {
      Title: title,
      "Content-Type": "text/plain",
      Markdown: "yes",
    };
    if (mediaThumbnail) {
      ntfyHeaders["Attach"] = mediaThumbnail;
    }
    /*const ntfyHeaders = new Headers();

        // 2. Append the required ntfy custom headers
        ntfyHeaders.append("Title", title);
        ntfyHeaders.append("X-Markdown", "yes"); // Use X-Markdown to prevent proxy stripping
        ntfyHeaders.append("Markdown", "yes");   // Backup flag for native ntfy parsing

        if (mediaThumbnail) {
            ntfyHeaders.append("Attach", mediaThumbnail);
        }
  
        const rawBodyBytes = new TextEncoder().encode(body);*/

      const payloadBlob = new Blob([body], { type: 'text/plain; charset=utf-8' });

      const ntfyRes = await fetch(NTFY_URL, {
        method: "POST",
        headers: ntfyHeaders,
        body: body,
      });

      if (ntfyRes.ok) {
        totalSentCount++;
        console.log(`Sent to NTFY: ${title}`);
      } else {
        const errorText = await ntfyRes.text();
        console.error(
          `NTFY error for ${title}, (${ntfyRes.status}): ${errorText}`,
        );
      }

      await new Promise((resolve) => setTimeout(resolve, 1000)); // Wait for 1 second (1000 milliseconds) before moving to the next item
  }

  console.log(
    `\n🎉 Process complete! Total notifications sent: ${totalSentCount}`,
  );
})();
