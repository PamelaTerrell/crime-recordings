import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { load, publication } from "./phase-b1-fixture.mjs";

const imageId = "33333333-3333-4333-8333-333333333333";
const version = "44444444-4444-4444-8444-444444444444";
const original = await sharp({ create: { width: 600, height: 800, channels: 3, background: "black" } })
  .withExif({ IFD0: { Artist: "TEST-PRIVATE" } }).jpeg().toBuffer();
const parent = { id: "parent", case_status: "published", published_at: "2020-01-01", recording_access_strategy: "members_only" };
const source = { id: imageId, case_id: parent.id, object_key: "original", access_level: "member", upload_pending: false,
  is_disturbing: true, is_published: true, is_public_teaser: true, mime_type: "image/jpeg" };

function fixture(role = "admin", interruptSecond = false) {
  const stored = new Map([["original", original]]);
  const reads = [];
  const photo = { ...source };
  const tables = { cases: [{ ...parent }], case_images: [photo], photo_teaser_reviews: [] };
  const admin = {
    from(table) {
      let data = tables[table];
      return {
        select() { return this; },
        eq(k, v) { data = data.filter(row => row[k] === v); return this; },
        in(k, values) { data = data.filter(row => values.includes(row[k])); return this; },
        returns() { return { data }; },
        async maybeSingle() { return { data: data[0] }; },
      };
    },
    async rpc(name, args) {
      if (name === "approve_suggested_previews") {
        assert.equal(args.actor, "staff");
        assert.equal(args.parent_id, parent.id);
        assert.deepEqual(args.revisions, tables.photo_teaser_reviews.map(row => row.version));
        for (const row of tables.photo_teaser_reviews) {
          assert(stored.has("public-photo-derivatives/v1/" + row.version + ".webp"));
          Object.assign(row, { approved: true, approved_at: new Date().toISOString() });
        }
        return { data: args.revisions.length };
      }
      assert.equal(name, "review_photo_teaser");
      if (args.action === "preview") tables.photo_teaser_reviews = [{
        slot: args.position_id, case_id: parent.id, reviewer: "staff", image_id: imageId, approved: false, version,
        digest: args.fingerprint, source_key: args.source, source_etag: args.etag, created_at: new Date().toISOString(),
        cases: tables.cases[0], case_images: photo,
      }];
      if (args.action === "approve") Object.assign(tables.photo_teaser_reviews[0], { approved: true, approved_at: new Date().toISOString() });
      if (args.action === "withdraw") tables.photo_teaser_reviews = [];
      return { data: version };
    },
  };
  const r2Client = { async send(command) {
    const { Key, Body } = command.input;
    if (Body) {
      assert.equal(command.input.IfNoneMatch, "*");
      assert.equal(command.input.CacheControl, "private, no-store");
      const keys = tables.photo_teaser_reviews.map(row => "public-photo-derivatives/v1/" + row.version + ".webp");
      assert(keys.includes(Key));
      if (interruptSecond && Key === keys[1]) throw Error("Simulated second write failure");
      stored.set(Key, Body);
      return {};
    }
    const bytes = stored.get(Key);
    const ETag = stored.get("original") === original ? "source" : "changed";
    if (command.constructor.name === "HeadObjectCommand") return { ETag };
    reads.push(Key);
    if (!bytes) throw Error("Missing");
    return { ETag, ContentLength: bytes.length, ContentType: "image/webp", Body: { transformToByteArray: async () => bytes } };
  } };
  const mocks = {
    "@/lib/r2": { r2BucketName: "fixture", r2Client },
    "@/lib/case-document-access": publication, "@/lib/supabase/admin": { supabaseAdmin: admin },
    "@/lib/supabase/server": { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: role && { id: "staff" } } }) } }) },
    "@/lib/admin-content-access": { readPrivilegedRole: async () => ({ data: { role } }) },
    sharp: { default: sharp },
  };
  const helper = load("src/lib/public-case-teaser.ts", mocks);
  const route = load("src/app/api/admin/case-images/[id]/teaser/route.ts", { ...mocks, "@/lib/public-case-teaser": helper });
  const post = async (action, data = {}, origin = "https://local.invalid") => route.POST(new Request("https://local.invalid/", {
    method: "POST", headers: { origin, host: "local.invalid", "content-type": "application/json" },
    body: JSON.stringify({ action, ...data }),
  }), { params: Promise.resolve({ id: imageId }) });
  const read = async () => (await helper.publicCaseTeasers([parent.id])).get(parent.id);
  return { tables, stored, reads, post, read, photo, previews: () => helper.casePhotoPreviews(parent.id) };
}

for (const role of [null, "editor", "researcher", "member"]) test(`no teaser management for ${role}`, async () => {
  const f = fixture(role);
  for (const action of ["preview", "approve", "withdraw", "approveSuggestions"]) assert.equal((await f.post(action)).status, role ? 403 : 401);
  assert.deepEqual(f.reads, []);
});

test("only reviewed bytes can be stored, delivered and withdrawn independently of the original", async () => {
  const f = fixture();
  assert.equal(await f.read(), undefined);
  assert.equal((await f.post("preview", {}, "https://other.invalid")).status, 403);
  const preview = await (await f.post("preview")).json();
  const bytes = Buffer.from(preview.preview, "base64");
  const meta = await sharp(bytes).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.width, 270);
  assert.equal(meta.height, 360);
  assert.equal(meta.exif, undefined);
  assert.equal(await f.read(), undefined);
  assert.equal((await f.post("approve", preview)).status, 400);
  assert.equal((await f.post("approve", { ...preview, confirmed: true, preview: original.toString("base64") })).status, 409);
  assert.equal(f.stored.size, 1);
  const approval = { ...preview, confirmed: true };
  assert.equal((await f.post("approve", approval)).status, 200);
  assert.equal((await f.post("approve", approval)).status, 409);
  assert.deepEqual(Buffer.from(await f.read()), bytes);
  assert.equal((await f.post("withdraw", { revision: version })).status, 200);
  assert.equal(await f.read(), undefined);
  assert.deepEqual(f.photo, source);
  assert.deepEqual(f.reads, ["original", "public-photo-derivatives/v1/" + version + ".webp"]);
});

for (const [name, change] of [
  ["missing publication date", f => f.tables.cases[0].published_at = null],
  ["missing access on showcase", f => { f.photo.access_level = null; f.tables.cases[0].recording_access_strategy = "fully_free"; }],
  ["missing publication", f => f.photo.is_published = null],
  ["unknown designation", f => f.photo.is_public_teaser = null],
  ["unsupported format", f => f.photo.mime_type = "image/svg+xml"],
  ["blank key", f => f.photo.object_key = "  "],
  ["no approval date", f => f.tables.photo_teaser_reviews[0].approved_at = null],
  ["no approval", f => f.tables.photo_teaser_reviews[0].approved = false],
  ["draft case", f => f.tables.cases[0].case_status = "draft"],
  ["future case", f => f.tables.cases[0].published_at = "2999-01-01"],
  ["unknown parent strategy", f => f.tables.cases[0].recording_access_strategy = null],
  ["unpublished", f => f.photo.is_published = false],
  ["incomplete upload", f => f.photo.upload_pending = true],
  ["no designation", f => f.photo.is_public_teaser = false],
  ["missing classification", f => f.photo.is_disturbing = null],
  ["unknown access", f => f.photo.access_level = "unknown"],
  ["foreign image", f => f.photo.case_id = "other"],
  ["key replaced", f => f.photo.object_key = "changed"],
  ["bytes replaced", f => f.stored.set("original", Buffer.from("changed"))],
  ["invalid storage path", f => f.tables.photo_teaser_reviews[0].version = "../original"],
  ["tampered derivative", f => f.stored.set("public-photo-derivatives/v1/" + version + ".webp", original)],
  ["missing derivative", f => f.stored.delete("public-photo-derivatives/v1/" + version + ".webp")],
]) test("fail closed: " + name, async () => {
  const f = fixture();
  const preview = await (await f.post("preview")).json();
  assert.equal((await f.post("approve", { ...preview, confirmed: true })).status, 200);
  change(f);
  assert.equal(await f.read(), undefined);
  assert.equal(f.reads.filter(k => k === "original").length, 1);
});

test("case-only approval cannot publish to the archive or change slots", async () => {
  const f = fixture();
  f.photo.is_public_teaser = false;
  assert.equal((await f.post("preview", { slot: 3 })).status, 400);
  const preview = await (await f.post("preview", { slot: 2 })).json();
  const confirm = { ...preview, confirmed: true };
  assert.equal((await f.post("approve", { ...confirm, slot: 1 })).status, 409);
  assert.equal(f.stored.size, 1);
  assert.equal((await f.post("approve", { ...confirm, slot: 2 })).status, 200);
  assert.equal(await f.read(), undefined);
  assert.equal((await f.previews()).length, 1);
  const row = f.tables.photo_teaser_reviews[0];
  const primaryVersion = "55555555-5555-4555-8555-555555555555";
  const key = "public-photo-derivatives/v1/" + primaryVersion + ".webp";
  const bytes = Buffer.from(preview.preview, "base64");
  f.stored.set(key, bytes);
  f.tables.photo_teaser_reviews.push({
    ...row, slot: 1, version: primaryVersion, image_id: "primary",
    case_images: { ...f.photo, id: "primary", is_public_teaser: true },
  });
  assert.equal((await f.previews()).length, 2);
  assert.deepEqual(Buffer.from(await f.read()), bytes);
  f.stored.set(key, original);
  assert.equal(await f.read(), undefined);
  assert.equal((await f.previews()).length, 1);
  f.stored.delete("public-photo-derivatives/v1/" + version + ".webp");
  assert.deepEqual(await f.previews(), []);
});

test("suggestions require an explicit confirmation for each distinct position", async () => {
  const f = fixture();
  const first = await (await f.post("preview")).json();
  const item = { ...first, slot: 1, id: imageId, confirmed: true };
  const second = { ...item, slot: 2, id: "22222222-2222-4222-8222-222222222222" };
  for (const items of [[], [item, item], [item, { ...second, confirmed: false }],
    [{ ...item, confirmed: false }], [item, { ...second, slot: 1 }]]) {
    assert.equal((await f.post("approveSuggestions", { items })).status, 400);
  }
  assert.equal((await f.post("approveSuggestions", { items: [item, second] })).status, 409);
  assert.equal(f.stored.size, 1);
  assert.equal(await f.read(), undefined);
});

for (const interrupt of [false, true]) test(
  interrupt ? "a failed second write publishes neither suggestion" : "one approval submits both reviewed copies together",
  async () => {
    const f = fixture("admin", interrupt);
    const preview = await (await f.post("preview")).json();
    const second = { ...f.photo, id: "55555555-5555-4555-8555-555555555555", is_public_teaser: false, object_key: "second" };
    f.tables.case_images.push(second);
    f.stored.set("second", original);
    const revision = "66666666-6666-4666-8666-666666666666";
    f.tables.photo_teaser_reviews.push({
      ...f.tables.photo_teaser_reviews[0], slot: 2, version: revision, image_id: second.id,
      case_images: second, source_key: second.object_key,
    });
    const items = [
      { ...preview, slot: 1, confirmed: true, id: imageId },
      { ...preview, revision, slot: 2, confirmed: true, id: second.id },
    ];
    const response = await f.post("approveSuggestions", { items });
    assert.equal(response.status, interrupt ? 503 : 200);
    assert.equal((await f.previews()).length, interrupt ? 0 : 2);
    assert.equal(Boolean(await f.read()), !interrupt);
    assert.equal(f.tables.photo_teaser_reviews.filter(row => row.approved).length, interrupt ? 0 : 2);
  },
);
