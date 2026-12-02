import { createHash } from "node:crypto";

import type { Page } from "@playwright/test";

import { generateHumanoidFile } from "@/lib/model-import/testing/humanoid-fixture";
import type { SceneDocument } from "@/lib/scene";

import { expectApiError } from "../fixtures/api-client";
import { requireFeatures } from "../fixtures/features";
import { makeScene } from "../fixtures/scenes";
import { expect, test } from "../fixtures/test";
import { axeViolations } from "../helpers/a11y";
import { GUEST_DRAFT_KEY } from "../helpers/editor";

/**
 * Static models — S6's QA cases for the release (ADR-074, TEST_PLAN §4.28 STM-10, STM-11): the
 * static-model offer after an unrecognised rig (STM-01 covers a file without a skeleton), and hide,
 * duplicate, delete and undo of an unlocked model, up to the limit of 8 per scene, in the editor and
 * on the server. Only humanoids generated in code are used; every request stays on localhost.
 */

type Prop = SceneDocument["props"][number];

const FIGURE = "fig_1";
const LIMIT = 8;

function prop(index: number): Prop {
  return {
    id: `prop_qa${index}`,
    name: `Box ${index}`,
    model: {
      source: "local",
      id: createHash("sha256").update(`qa-${index}`).digest("hex"),
      name: `box-${index}.glb`,
      format: "glb",
    },
    size: [0.5, 0.9, 0.4],
    transform: { position: [-1.5 + index * 0.6, 0, 1.4], rotation: [0, 0, 0], scale: 1 },
    visible: true,
    locked: false,
  };
}

const props = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __artikin: { getDocument(): SceneDocument } }).__artikin.getDocument()
        .props,
  );

const cloudAvailability = (page: Page) =>
  page.evaluate(() => {
    const hook = (
      window as unknown as { __artikinModelImport?: { cloud(): { availability: string } } }
    ).__artikinModelImport;
    return hook ? hook.cloud().availability : null;
  });

test.describe("Static models — QA", () => {
  test.beforeEach(() => requireFeatures("editor", "modelImport", "staticModels"));

  test("STM-10 a rigged file whose bones Artikin doesn't recognise gets the static-model offer too @p1", async ({
    page,
    editor,
  }, testInfo) => {
    const { bytes, fileName } = generateHumanoidFile({ flavor: "mixamo", naming: "numbered" });
    const id = createHash("sha256").update(Buffer.from(bytes)).digest("hex");
    await editor.openGuest();
    const before = await editor.getDocument();
    await editor.selectInOutliner(FIGURE);
    await page.getByTestId("figure-model-import").click();
    const dialog = page.getByTestId("model-import-dialog");
    await dialog
      .getByTestId("model-import-file-input")
      .setInputFiles({ name: fileName, mimeType: "model/gltf-binary", buffer: Buffer.from(bytes) });
    await expect(dialog.getByText(fileName)).toBeVisible();
    await dialog.getByTestId("model-import-rights").check();
    await expect.poll(() => cloudAvailability(page)).not.toBe("unknown");
    await dialog.getByTestId("model-import-submit").click();
    await expect(dialog.getByTestId("model-import-error")).toHaveAttribute(
      "data-code",
      "UNSUPPORTED_RIG",
      {
        timeout: 30_000,
      },
    );
    const offer = dialog.getByTestId("model-import-static-offer");
    await expect(offer).toBeVisible();
    expect(await axeViolations(page, testInfo, "static offer after an unsupported rig")).toEqual(
      [],
    );
    await offer.getByTestId("model-import-static").click();
    await expect(dialog).toBeHidden({ timeout: 45_000 });

    const after = await editor.getDocument();
    expect(
      after.props.map((item) => item.model.id),
      "one static model with the file",
    ).toEqual([id]);
    expect(after.mannequins, "the figure is unchanged").toEqual(before.mannequins);
  });

  test("STM-11 hide, duplicate and delete are undo steps; a scene holds 8 static models, and so does the server @p1", async ({
    page,
    editor,
    signedInApi,
  }) => {
    test.setTimeout(120_000);
    await page.goto("/robots.txt");
    await page.evaluate(([key, value]) => window.localStorage.setItem(key, value), [
      GUEST_DRAFT_KEY,
      JSON.stringify({ ...makeScene(), props: [prop(1)] }),
    ] as const);
    await editor.openGuest();
    const first = prop(1).id;
    await editor.selectInOutliner(first);
    await expect(page.getByTestId("prop-panel")).toBeVisible();

    // Hide, then undo and redo.
    await page.getByTestId("prop-visibility").click();
    await expect.poll(async () => (await props(page))[0]?.visible).toBe(false);
    await editor.shortcut("ControlOrMeta+z");
    await expect
      .poll(async () => (await props(page))[0]?.visible, { message: "undo shows it again" })
      .toBe(true);
    await editor.shortcut("ControlOrMeta+Shift+z");
    await expect
      .poll(async () => (await props(page))[0]?.visible, { message: "redo hides it" })
      .toBe(false);
    await editor.shortcut("ControlOrMeta+z");
    await expect.poll(async () => (await props(page))[0]?.visible).toBe(true);

    // Duplicate: the same file, another id; undo removes the copy.
    await editor.selectInOutliner(first);
    await page.getByTestId("prop-duplicate").click();
    await expect.poll(async () => (await props(page)).length).toBe(2);
    const [original, copy] = await props(page);
    expect(copy?.model, "the copy shows the same file").toEqual(original?.model);
    expect(copy?.id).not.toBe(original?.id);
    await editor.shortcut("ControlOrMeta+z");
    await expect
      .poll(async () => (await props(page)).length, { message: "undo removes the copy" })
      .toBe(1);

    // Delete from the outliner's menu; undo brings it back unchanged.
    const kept = (await props(page))[0];
    await editor.outlinerItem(first).getByTestId("outliner-item-menu").click();
    await page.getByTestId("outliner-delete").click();
    await expect.poll(async () => (await props(page)).length).toBe(0);
    await editor.shortcut("ControlOrMeta+z");
    await expect
      .poll(async () => (await props(page))[0], { message: "undo restores it" })
      .toEqual(kept);

    // Up to 8: duplicates stop at the limit with a notice; the static import entry is disabled.
    await editor.selectInOutliner(first);
    for (let count = 1; count < LIMIT; count += 1) {
      await page.getByTestId("prop-duplicate").click();
      await expect.poll(async () => (await props(page)).length).toBe(count + 1);
    }
    await expect(page.getByTestId("outliner-props")).toContainText(`Models ${LIMIT}/${LIMIT}`);
    await page.getByTestId("prop-duplicate").click();
    await expect(editor.toast(`A scene can hold up to ${LIMIT} static models`)).toBeVisible();
    await editor.shortcut("ControlOrMeta+d");
    expect((await props(page)).length, "still 8").toBe(LIMIT);
    await page.getByTestId("toolbar-add-figure").click();
    await expect(page.getByTestId("add-figure-import-static")).toBeDisabled();
    await page.keyboard.press("Escape");

    // The server keeps the same limit.
    const nine = Array.from({ length: LIMIT + 1 }, (_, index) => prop(index + 1));
    await expectApiError(
      await signedInApi.api.raw("POST", "/api/workspaces", {
        data: { scene: { ...makeScene(), props: nine } },
      }),
      400,
      "VALIDATION_ERROR",
    );
    const { id } = await signedInApi.api.create({
      scene: { ...makeScene(), props: nine.slice(0, LIMIT) },
    });
    const stored = await signedInApi.api.get(id);
    expect(stored.scene.props, "8 are kept").toHaveLength(LIMIT);
    await expectApiError(
      await signedInApi.api.raw("PATCH", `/api/workspaces/${id}`, {
        data: { scene: { ...stored.scene, props: nine } },
      }),
      400,
      "VALIDATION_ERROR",
    );
  });
});
