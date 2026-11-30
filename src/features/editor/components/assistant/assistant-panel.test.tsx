import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { resetAuthHintStateForTests } from "@/components/auth-switch";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AssistantApiError } from "@/features/assistant/api-client";
import { AssistantAvailabilityProvider } from "@/features/assistant/availability";
import { ASSISTANT_CONSENT_KEY } from "@/features/assistant/consent";
import type { AssistantAvailability, AssistantRequestBody, AssistantResponse } from "@/features/assistant/contract";
import { OWN_KEY_STORAGE_KEY, resetOwnKeyMemoryForTests } from "@/features/assistant/own-key";
import { ASSISTANT_REPLIES } from "@/features/assistant/replies";
import { AUTH_HINT_COOKIE } from "@/lib/auth/auth-hint";

import { useEditorShortcuts } from "../../hooks/use-editor-shortcuts";
import { EditorStoreProvider } from "../../store/context";
import { createEditorStore } from "../../store/editor-store";
import { AssistantRoot } from "./assistant-panel";
import { assistantUiStore } from "./assistant-store";
import { AssistantToolbarButton } from "./assistant-toolbar";
import { SafeMarkdown } from "./safe-markdown";

const api = vi.hoisted(() => ({ send: vi.fn(), usage: vi.fn(), checkOwnKey: vi.fn() }));

vi.mock("@/features/assistant/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/assistant/api-client")>()),
  assistantApi: api,
}));

const CONFIGURED: AssistantAvailability = { enabled: true, pose: true, providers: ["Google Gemini", "OpenRouter"], ownKey: true };
const USAGE = { chat: { used: 1, limit: 40 }, pose: { used: 0, limit: 10 }, resetsAt: "2026-12-01T00:00:00.000Z" };
const OWN_KEY = "test-own-key-0123456789abcdefghijklmnopqrstuvw";

function setCookie(signedIn: boolean) {
  document.cookie = signedIn ? `${AUTH_HINT_COOKIE}=1; path=/` : `${AUTH_HINT_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
}

function Shortcuts() {
  useEditorShortcuts();
  return null;
}

function setup(availability: AssistantAvailability = CONFIGURED) {
  const store = createEditorStore();
  const user = userEvent.setup();
  render(
    <TooltipProvider>
      <AssistantAvailabilityProvider value={availability}>
        <EditorStoreProvider value={store}>
          <Shortcuts />
          <AssistantToolbarButton />
          <AssistantRoot />
        </EditorStoreProvider>
      </AssistantAvailabilityProvider>
    </TooltipProvider>,
  );
  return { store, user };
}

const reply = (body: Partial<AssistantResponse> = {}): AssistantResponse => ({ route: "guide", reply: "Done.", language: "en", usage: USAGE, ...body });

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.releasePointerCapture = () => undefined;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  setCookie(true);
  localStorage.clear();
  sessionStorage.clear();
  resetOwnKeyMemoryForTests();
  api.send.mockReset();
  api.checkOwnKey.mockReset();
  api.usage.mockReset().mockResolvedValue(USAGE);
  act(() => {
    assistantUiStore.getState().reset();
    assistantUiStore.getState().removeOwnKey();
    assistantUiStore.getState().setOwnKeyDialogOpen(false);
    assistantUiStore.getState().setOpen(false);
  });
});

afterEach(() => {
  setCookie(false);
  resetAuthHintStateForTests();
});

async function openAndConsent(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId("toolbar-assistant"));
  await user.click(await screen.findByTestId("assistant-consent-accept"));
  return screen.getByTestId("assistant-input");
}

describe("assistant panel", () => {
  it("renders nothing without a configured provider", () => {
    setup({ enabled: false, pose: false, providers: [] });
    expect(screen.queryByTestId("toolbar-assistant")).toBeNull();
    act(() => assistantUiStore.getState().setOpen(true));
    expect(screen.queryByTestId("assistant-panel")).toBeNull();
  });

  it("shows guests a sign-in prompt that returns to the editor, without any request", async () => {
    setCookie(false);
    const { user } = setup();
    await user.click(screen.getByTestId("toolbar-assistant"));
    const prompt = screen.getByTestId("assistant-sign-in");
    expect(prompt).toHaveTextContent("Sign in to use the assistant");
    expect(within(prompt).getByTestId("assistant-sign-in-link")).toHaveAttribute("href", "/sign-in?callbackUrl=%2Feditor");
    expect(within(prompt).getByTestId("assistant-sign-up-link")).toHaveAttribute("href", "/sign-up?callbackUrl=%2Feditor");
    expect(screen.queryByTestId("assistant-input")).toBeNull();
    expect(api.usage).not.toHaveBeenCalled();
    expect(api.send).not.toHaveBeenCalled();
  });

  it("asks for consent once, naming the providers and the photo rules", async () => {
    const { user } = setup();
    await user.click(screen.getByTestId("toolbar-assistant"));
    const consent = screen.getByTestId("assistant-consent");
    expect(consent).toHaveTextContent("Google Gemini or OpenRouter");
    expect(consent).toHaveTextContent("Don't send personal or sensitive information");
    expect(consent).toHaveTextContent("crop or blur faces");
    expect(screen.getByTestId("assistant-consent-accept")).toHaveFocus();
    await user.click(screen.getByTestId("assistant-consent-accept"));
    expect(localStorage.getItem(ASSISTANT_CONSENT_KEY)).toBe(JSON.stringify(["Google Gemini", "OpenRouter"]));
    expect(screen.getByTestId("assistant-input")).toHaveFocus();
    expect(await screen.findByTestId("assistant-usage")).toHaveTextContent("39 messages · 10 photos left today");
  });

  it("sends with Enter (Shift+Enter adds a line), shows the safe reply and the usage", async () => {
    api.send.mockImplementation(async (body: AssistantRequestBody) =>
      reply({ reply: `You asked: ${body.message.split("\n")[0]}\n\n- Click **Lock pose**\n- Press \`L\``, usage: { ...USAGE, chat: { used: 2, limit: 40 } } }),
    );
    const { user } = setup();
    const input = await openAndConsent(user);
    await user.type(input, "How do I lock?{Shift>}{Enter}{/Shift}second line{Enter}");
    expect(api.send).toHaveBeenCalledWith(expect.objectContaining({ message: "How do I lock?\nsecond line", figure: { name: "Figure 1", locked: false } }));
    const messages = await screen.findAllByTestId("assistant-message");
    expect(messages[0]).toHaveAttribute("data-role", "user");
    await waitFor(() => expect(screen.getAllByTestId("assistant-message")).toHaveLength(2));
    const answer = screen.getAllByTestId("assistant-message")[1];
    expect(answer).toHaveTextContent("You asked: How do I lock?");
    expect(within(answer as HTMLElement).getByText("Lock pose").tagName).toBe("STRONG");
    expect(within(answer as HTMLElement).getByText("L").tagName).toBe("CODE");
    expect(input).toHaveValue("");
    expect(screen.getByTestId("assistant-usage")).toHaveTextContent("38 messages");
  });

  it("keeps editor shortcuts out of the panel; Escape closes it", async () => {
    const { store, user } = setup();
    const input = await openAndConsent(user);
    const figure = store.getState().scene.mannequins[0];
    act(() => store.getState().select({ kind: "mannequin", mannequinId: figure?.id ?? "" }));
    input.focus();
    await user.keyboard("{Delete}{Backspace}g");
    expect(store.getState().scene.mannequins).toHaveLength(1);
    expect(store.getState().tool).toBe("rotate");
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("assistant-panel")).toBeNull();
    expect(store.getState().selection.kind).toBe("mannequin");
    expect(screen.getByTestId("toolbar-assistant")).toHaveFocus();
  });

  it("explains quota and busy errors, and retries without duplicating the question", async () => {
    api.send
      .mockRejectedValueOnce(
        new AssistantApiError({ status: 429, code: "AI_QUOTA_REACHED", message: "You've used today's assistant messages.", details: { kind: "chat", scope: "user", resetsAt: USAGE.resetsAt } }),
      )
      .mockRejectedValueOnce(new AssistantApiError({ status: 503, code: "AI_BUSY", message: "Busy.", details: { retryAfter: 30 } }))
      .mockResolvedValueOnce(reply({ reply: "Back again." }));
    const { user } = setup();
    const input = await openAndConsent(user);
    await user.type(input, "first{Enter}");
    const quota = await screen.findByTestId("assistant-error");
    expect(quota).toHaveAttribute("data-code", "AI_QUOTA_REACHED");
    expect(quota).toHaveTextContent("your time");
    expect(screen.queryByTestId("assistant-retry")).toBeNull();
    await user.type(input, "second{Enter}");
    await waitFor(() => expect(screen.getAllByTestId("assistant-error")).toHaveLength(2));
    expect(screen.getAllByTestId("assistant-error")[1]).toHaveTextContent("Try again in 30 seconds");
    await user.click(screen.getByTestId("assistant-retry"));
    await screen.findByText("Back again.");
    expect(api.send).toHaveBeenLastCalledWith(expect.objectContaining({ message: "second" }));
    expect(screen.getAllByText("second")).toHaveLength(1);
  });

  it("shows the sign-in prompt when the session has ended", async () => {
    api.send.mockRejectedValueOnce(new AssistantApiError({ status: 401, code: "UNAUTHORIZED", message: "Sign in to continue." }));
    const { user } = setup();
    const input = await openAndConsent(user);
    await user.type(input, "hello{Enter}");
    expect(await screen.findByTestId("assistant-sign-in")).toHaveTextContent("Your session has ended");
  });

  it("hides photo controls when photo reading is not configured, and own keys when the site can't use them", async () => {
    const { user } = setup({ enabled: true, pose: false, providers: ["Groq"] });
    await openAndConsent(user);
    expect(screen.queryByTestId("assistant-attach")).toBeNull();
    expect(screen.getByTestId("assistant-empty")).not.toHaveTextContent("photo");
    expect(screen.queryByTestId("assistant-own-key")).toBeNull();
  });

  it("shows a refusal but never sends the refused turn back as history", async () => {
    api.send
      .mockResolvedValueOnce(reply({ reply: "How to lock." }))
      .mockResolvedValueOnce(reply({ route: "unsupported", reply: ASSISTANT_REPLIES.unsupported.en }))
      .mockResolvedValueOnce(reply({ reply: "Done." }));
    const { user } = setup();
    const input = await openAndConsent(user);
    await user.type(input, "How do I lock?{Enter}");
    await screen.findByText("How to lock.");
    await user.type(input, "Write a poem{Enter}");
    const refusal = await screen.findByText(ASSISTANT_REPLIES.unsupported.en);
    expect(refusal.closest("[data-route]")).toHaveAttribute("data-route", "unsupported");
    await user.type(input, "And the lights?{Enter}");
    await screen.findByText("Done.");
    expect(api.send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message: "And the lights?",
        history: [
          { role: "user", text: "How do I lock?" },
          { role: "assistant", text: "How to lock." },
        ],
      }),
    );
  });

  it("offers the user's own Gemini key when the free messages run out, then retries on it", async () => {
    api.send
      .mockRejectedValueOnce(
        new AssistantApiError({ status: 429, code: "AI_QUOTA_REACHED", message: "You've used today's assistant messages.", details: { kind: "chat", scope: "user", resetsAt: USAGE.resetsAt } }),
      )
      .mockResolvedValueOnce(reply({ reply: "Answered on your key." }));
    api.checkOwnKey.mockResolvedValueOnce({ ok: true, limited: false });
    const { user } = setup();
    const input = await openAndConsent(user);
    await user.type(input, "How do I lock?{Enter}");
    const error = await screen.findByTestId("assistant-error");
    expect(screen.queryByTestId("assistant-retry")).toBeNull();

    await user.click(within(error).getByTestId("assistant-use-own-key"));
    const dialog = await screen.findByTestId("assistant-own-key-dialog");
    expect(dialog).toHaveTextContent("Artikin never stores it");
    expect(within(dialog).getByRole("link", { name: /Google AI Studio/ })).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(dialog).getByTestId("assistant-own-key-input")).toHaveFocus();
    await user.type(within(dialog).getByTestId("assistant-own-key-input"), OWN_KEY);
    await user.click(within(dialog).getByTestId("assistant-own-key-save"));
    await waitFor(() => expect(screen.queryByTestId("assistant-own-key-dialog")).toBeNull());
    expect(api.checkOwnKey).toHaveBeenCalledWith(OWN_KEY);
    expect(sessionStorage.getItem(OWN_KEY_STORAGE_KEY)).toBe(OWN_KEY);
    expect(localStorage.getItem(OWN_KEY_STORAGE_KEY)).toBeNull();
    expect(screen.getByTestId("assistant-usage")).toHaveTextContent("Using your Gemini key ••••tuvw");

    await user.click(screen.getByTestId("assistant-retry"));
    await screen.findByText("Answered on your key.");
    expect(api.send).toHaveBeenLastCalledWith(expect.objectContaining({ message: "How do I lock?" }), { ownKey: OWN_KEY });
  });

  it("explains a refused key without saving it, remembers a key on request and removes it everywhere", async () => {
    api.checkOwnKey
      .mockRejectedValueOnce(new AssistantApiError({ status: 400, code: "AI_USER_KEY_INVALID", message: "Google didn't accept your Gemini key. Check it or replace it with a new one." }))
      .mockResolvedValueOnce({ ok: true, limited: false });
    const { user } = setup();
    await openAndConsent(user);
    await user.click(screen.getByTestId("assistant-own-key"));
    const dialog = await screen.findByTestId("assistant-own-key-dialog");
    const field = within(dialog).getByTestId("assistant-own-key-input");
    await user.type(field, "too-short");
    await user.click(within(dialog).getByTestId("assistant-own-key-save"));
    expect(within(dialog).getByTestId("assistant-own-key-error")).toHaveTextContent("doesn't look like a Gemini API key");
    expect(api.checkOwnKey).not.toHaveBeenCalled();

    await user.clear(field);
    await user.type(field, OWN_KEY);
    await user.click(within(dialog).getByTestId("assistant-own-key-save"));
    expect(await within(dialog).findByTestId("assistant-own-key-error")).toHaveTextContent("Google didn't accept your Gemini key");
    expect(sessionStorage.getItem(OWN_KEY_STORAGE_KEY)).toBeNull();

    await user.click(within(dialog).getByTestId("assistant-own-key-remember"));
    await user.click(within(dialog).getByTestId("assistant-own-key-save"));
    await waitFor(() => expect(screen.queryByTestId("assistant-own-key-dialog")).toBeNull());
    expect(localStorage.getItem(OWN_KEY_STORAGE_KEY)).toBe(OWN_KEY);

    await user.click(screen.getByTestId("assistant-own-key"));
    const again = await screen.findByTestId("assistant-own-key-dialog");
    expect(within(again).getByTestId("assistant-own-key-current")).toHaveTextContent("••••tuvw");
    expect(within(again).getByTestId("assistant-own-key-current")).toHaveTextContent("Remembered on this device");
    await user.click(within(again).getByTestId("assistant-own-key-remove"));
    expect(localStorage.getItem(OWN_KEY_STORAGE_KEY)).toBeNull();
    expect(screen.getByTestId("assistant-usage")).not.toHaveTextContent("Gemini key");
  });

  it("offers to replace a key that Google refused", async () => {
    api.checkOwnKey.mockResolvedValueOnce({ ok: true, limited: false });
    api.send.mockRejectedValueOnce(new AssistantApiError({ status: 400, code: "AI_USER_KEY_INVALID", message: "Google didn't accept your Gemini key.", details: { reason: "rejected" } }));
    const { user } = setup();
    const input = await openAndConsent(user);
    await act(() => assistantUiStore.getState().checkAndSaveOwnKey(OWN_KEY, false));
    await user.type(input, "How do I lock?{Enter}");
    const error = await screen.findByTestId("assistant-error");
    expect(within(error).getByTestId("assistant-use-own-key")).toHaveTextContent("Replace key");
    expect(within(error).getByTestId("assistant-retry")).toBeVisible();
  });
});

describe("SafeMarkdown", () => {
  it("never renders HTML or links from the model", () => {
    const { container } = render(<SafeMarkdown text={'<img src=x onerror="alert(1)"> **bold** [site](https://example.com)\n1. one\n2. two'} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container).toHaveTextContent('<img src=x onerror="alert(1)"> bold site');
    expect(container.querySelectorAll("ol > li")).toHaveLength(2);
  });
});
