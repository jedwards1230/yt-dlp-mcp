/** @file Addresses for a video. Only what is certain from the id and URL; nothing is looked up. */

/** The only image host. The server declares it in the app's CSP (internal/mcpserver/apps.go), so the two must agree. */
const IMAGE_ORIGIN = "https://i.ytimg.com";

const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"]);

export interface VideoRef {
  id: string;
  url: string;
}

export function isYouTube({ id, url }: VideoRef): boolean {
  const parsed = parse(url);
  return /^[A-Za-z0-9_-]{11}$/.test(id) && parsed !== undefined && YOUTUBE_HOSTS.has(parsed.hostname);
}

/** The page to open for a video, or undefined when its address is not a plain web address. */
export function watchUrl(video: VideoRef): string | undefined {
  return isYouTube(video) ? `https://www.youtube.com/watch?v=${video.id}` : parse(video.url)?.href;
}

/** The 320x180 thumbnail, or undefined for a site whose image address does not follow from the id. */
export function thumbnailUrl(video: VideoRef): string | undefined {
  return isYouTube(video) ? `${IMAGE_ORIGIN}/vi/${video.id}/mqdefault.jpg` : undefined;
}

function parse(url: string): URL | undefined {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed : undefined;
  } catch {
    return undefined;
  }
}
