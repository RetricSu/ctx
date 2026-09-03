import assert from "node:assert/strict";
import test from "node:test";
import {
  composerDraftKey,
  disposeComposerDrafts,
  emptyComposerDraft,
  isEmptyComposerDraft,
  stashComposerDraft,
  switchComposerDraft,
  takeComposerDraft,
  type ComposerDraft,
} from "./composer-drafts.js";

test("composer draft keys distinguish the project row from a task chat", () => {
  assert.equal(composerDraftKey(null, null), null);
  assert.equal(composerDraftKey(undefined, "task_1"), null);
  assert.equal(composerDraftKey("repo_1", null), "project:repo_1");
  assert.equal(composerDraftKey("repo_1", undefined), "project:repo_1");
  assert.equal(composerDraftKey("repo_1", "task_1"), "task:task_1");
});

test("empty drafts are whitespace and attachment aware", () => {
  assert.equal(isEmptyComposerDraft(emptyComposerDraft()), true);
  assert.equal(isEmptyComposerDraft({ value: "   ", imageAttachments: [], fileAttachments: [] }), true);
  assert.equal(isEmptyComposerDraft({ value: "hello", imageAttachments: [], fileAttachments: [] }), false);
  assert.equal(isEmptyComposerDraft({ value: "", imageAttachments: [{ previewUrl: "blob:a" }], fileAttachments: [] }), false);
  assert.equal(isEmptyComposerDraft({
    value: "",
    imageAttachments: [],
    fileAttachments: [{ id: "f1", name: "notes.md", text: "# hi" }],
  }), false);
});

test("switching away from the project row restores text and attachments later", () => {
  const drafts = new Map<string, ComposerDraft>();
  const released: string[] = [];
  const projectKey = composerDraftKey("repo_1", null);
  const taskKey = composerDraftKey("repo_1", "task_1");
  const projectDraft = {
    value: "ship the kickoff prompt",
    imageAttachments: [{ previewUrl: "blob:project" }],
    fileAttachments: [{ id: "f1", name: "notes.md", text: "# hi" }],
  };

  const openedTask = switchComposerDraft({
    drafts,
    fromKey: projectKey,
    toKey: taskKey,
    current: projectDraft,
    releasePreviewUrl: (url) => released.push(url),
  });
  assert.deepEqual(openedTask, emptyComposerDraft());
  assert.equal(released.length, 0);

  const returned = switchComposerDraft({
    drafts,
    fromKey: taskKey,
    toKey: projectKey,
    current: {
      value: "follow-up that was not sent",
      imageAttachments: [{ previewUrl: "blob:task" }],
      fileAttachments: [{ id: "f2", name: "setup.sh", text: "echo hi" }],
    },
    releasePreviewUrl: (url) => released.push(url),
  });
  assert.deepEqual(returned, projectDraft);
  assert.equal(released.length, 0);

  const backToTask = switchComposerDraft({
    drafts,
    fromKey: projectKey,
    toKey: taskKey,
    current: returned,
    releasePreviewUrl: (url) => released.push(url),
  });
  assert.equal(backToTask.value, "follow-up that was not sent");
  assert.deepEqual(backToTask.imageAttachments, [{ previewUrl: "blob:task" }]);
  assert.deepEqual(backToTask.fileAttachments, [{ id: "f2", name: "setup.sh", text: "echo hi" }]);
  assert.deepEqual(released, []);
});

test("sending a project draft does not restore it after the new task is selected", () => {
  const drafts = new Map<string, ComposerDraft>();
  const released: string[] = [];
  const projectKey = composerDraftKey("repo_1", null);
  const taskKey = composerDraftKey("repo_1", "task_new");

  stashComposerDraft(
    drafts,
    projectKey,
    { value: "create this task", imageAttachments: [{ previewUrl: "blob:sent" }], fileAttachments: [] },
    (url) => released.push(url),
  );
  takeComposerDraft(drafts, projectKey);

  const afterSend = switchComposerDraft({
    drafts,
    fromKey: projectKey,
    toKey: taskKey,
    current: emptyComposerDraft(),
    releasePreviewUrl: (url) => released.push(url),
  });
  assert.deepEqual(afterSend, emptyComposerDraft());

  const returned = switchComposerDraft({
    drafts,
    fromKey: taskKey,
    toKey: projectKey,
    current: emptyComposerDraft(),
    releasePreviewUrl: (url) => released.push(url),
  });
  assert.deepEqual(returned, emptyComposerDraft());
  assert.deepEqual(released, []);
});

test("stashing an empty draft drops the previous attachments", () => {
  const drafts = new Map<string, ComposerDraft>();
  const released: string[] = [];
  const key = composerDraftKey("repo_1", null);
  stashComposerDraft(
    drafts,
    key,
    { value: "keep me", imageAttachments: [{ previewUrl: "blob:old" }], fileAttachments: [] },
    (url) => released.push(url),
  );
  stashComposerDraft(drafts, key, emptyComposerDraft(), (url) => released.push(url));
  assert.deepEqual(takeComposerDraft(drafts, key), emptyComposerDraft());
  assert.deepEqual(released, ["blob:old"]);
});

test("replacing a stored draft only revokes attachments that were dropped", () => {
  const drafts = new Map<string, ComposerDraft>();
  const released: string[] = [];
  const key = composerDraftKey("repo_1", "task_1");
  const kept = { previewUrl: "blob:kept" };
  stashComposerDraft(
    drafts,
    key,
    { value: "one", imageAttachments: [kept, { previewUrl: "blob:gone" }], fileAttachments: [] },
    (url) => released.push(url),
  );
  stashComposerDraft(
    drafts,
    key,
    { value: "two", imageAttachments: [kept, { previewUrl: "blob:new" }], fileAttachments: [] },
    (url) => released.push(url),
  );
  assert.deepEqual(released, ["blob:gone"]);
  assert.deepEqual(takeComposerDraft(drafts, key), {
    value: "two",
    imageAttachments: [kept, { previewUrl: "blob:new" }],
    fileAttachments: [],
  });
});

test("dispose releases every stored preview URL", () => {
  const drafts = new Map<string, ComposerDraft>();
  const released: string[] = [];
  stashComposerDraft(
    drafts,
    composerDraftKey("repo_1", null),
    { value: "a", imageAttachments: [{ previewUrl: "blob:a" }], fileAttachments: [] },
    (url) => released.push(url),
  );
  stashComposerDraft(
    drafts,
    composerDraftKey("repo_1", "task_1"),
    { value: "b", imageAttachments: [{ previewUrl: "blob:b" }], fileAttachments: [] },
    (url) => released.push(url),
  );
  disposeComposerDrafts(drafts, (url) => released.push(url));
  assert.deepEqual(released, ["blob:a", "blob:b"]);
  assert.equal(drafts.size, 0);
});
