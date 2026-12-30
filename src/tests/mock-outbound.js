const mediaId = "123";
const tweetId = "456";

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (
      url.hostname === "images.example" && url.pathname === "/thumbnail.png"
    ) {
      return new Response(new Uint8Array([137, 80, 78, 71]), {
        headers: { "Content-Type": "image/png" },
      });
    }
    if (
      url.hostname !== "api.x.com" || request.method !== "POST" ||
      !request.headers.get("Authorization")?.startsWith("OAuth ")
    ) {
      return new Response("Unexpected outbound request", { status: 400 });
    }
    switch (url.pathname) {
      case "/2/media/upload/initialize":
      case `/2/media/upload/${mediaId}/finalize`:
        return Response.json({ data: { id: mediaId } });
      case `/2/media/upload/${mediaId}/append`: {
        const bytes = new Uint8Array(await request.arrayBuffer());
        const raw = new TextDecoder().decode(bytes);
        const boundary = request.headers.get("content-type")?.split(
          "boundary=",
        )[1];
        const mediaHeader =
          'name="media"\r\nContent-Type: application/octet-stream\r\n\r\n';
        const mediaIndex = raw.indexOf(mediaHeader);
        const expected = [137, 80, 78, 71];
        return boundary && raw.startsWith(`--${boundary}\r\n`) &&
            raw.includes('name="segment_index"\r\n\r\n0\r\n') &&
            mediaIndex !== -1 &&
            expected.every((byte, i) =>
              bytes[mediaIndex + mediaHeader.length + i] === byte
            )
          ? Response.json({ data: { id: mediaId } })
          : new Response(
            "Media upload is missing the expected multipart fields",
            { status: 400 },
          );
      }
      case "/2/tweets": {
        const body = await request.json();
        return body.text.includes("SamplePage") &&
            body.media?.media_ids?.[0] === mediaId
          ? Response.json({ data: { id: tweetId, text: body.text } }, {
            status: 201,
          })
          : new Response("Tweet is missing the page or uploaded media", {
            status: 400,
          });
      }
      default:
        return new Response("Unknown test path", { status: 404 });
    }
  },
};
