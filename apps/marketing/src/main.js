import "./style.css";
import "./start.css";
import "./install.css";

import { copy, roomMembers } from "./demo-copy.js";

const language = document.documentElement.lang;
const text = copy[language] ?? copy.en;
const ui = text.ui;
const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ""));

// Marks and colours stay in code; names and roles follow the page's language.
const marks = {
  ava: { mark: "A", color: "peach", friend: true },
  max: { mark: "M", color: "blue", friend: true },
  kit: { mark: "✦", color: "lime", ai: true },
  scout: { mark: "✳", color: "", ai: true },
  draft: { mark: "✳", color: "", ai: true },
  you: { mark: "Y", color: "blue" },
};
const people = Object.fromEntries(
  Object.entries(marks).map(([key, mark]) => [key, { ...mark, ...text.people[key] }]),
);
const rooms = text.rooms;

const timeline = document.querySelector("[data-timeline]");
const memberList = document.querySelector("[data-members]");
const roomLabels = document.querySelectorAll("[data-room-name]");
const detail = document.querySelector("[data-room-detail]");
const composer = document.querySelector("[data-composer]");
const messageField = composer.querySelector("input");
const sendButton = composer.querySelector("button");
const chatStatus = document.querySelector("[data-chat-status]");
const scenarioButtons = document.querySelectorAll("[data-scenario]");
const inviteDialog = document.querySelector("[data-invite-dialog]");
const copyStatus = document.querySelector("[data-copy-status]");
const invitation = document.querySelector("#invite-link");
const demoURL = new URL(location.href);
const requested = demoURL.searchParams.get("demo");
let current = Object.hasOwn(rooms, requested) ? requested : "weekend";
const invitedRoom = demoURL.searchParams.get("invited") === "1" ? current : null;
const state = new Map(Object.keys(rooms).map((key) => [key, { messages: [], draft: "", selection: null, vote: null }]));

function el(tag, { text, className, ...attributes } = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function avatar({ mark, color }) {
  return el("span", { className: `avatar ${color}`, text: mark, "aria-hidden": "true" });
}

function bubble([key, text]) {
  const person = people[key];
  const isAI = person.ai === true;
  const row = el("article", { className: `message ${isAI ? "ai" : key === "you" ? "you" : "friend"}` });
  const content = el("div");
  const heading = el("div", { className: "message-head" });
  heading.append(el("b", { text: person.name }));
  if (isAI) heading.append(el("small", { text: ui.aiBadge }));
  content.append(heading, el("div", { className: "message-bubble", text }));
  row.append(avatar(person), content);
  return row;
}

function poll(room, session) {
  const form = el("form");
  const field = el("fieldset", { className: "poll", "data-testid": "marketing-poll" });
  field.append(el("legend", { text: room.question }));
  room.choices.forEach((choice, index) => {
    const label = el("label", { className: "poll-option" });
    const input = el("input", { type: "radio", name: "choice", value: index, required: "", "data-testid": `marketing-poll-option-${index}` });
    input.checked = (session.vote ?? session.selection) === index;
    input.addEventListener("change", () => { session.selection = index; });
    input.disabled = session.vote !== null;
    label.append(input, document.createTextNode(choice));
    field.append(label);
  });
  if (session.vote === null) {
    field.append(el("button", { type: "submit", className: "vote", text: ui.vote, "data-testid": "marketing-vote" }));
  } else {
    field.append(el("p", { className: "poll-result", text: fill(ui.voteSavedFor, { choice: room.choices[session.vote] }) }));
  }
  form.append(field);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const choice = new FormData(form).get("choice");
    if (choice === null || session.vote !== null) return;
    session.vote = Number(choice);
    chatStatus.textContent = fill(ui.voteSavedStatus, { choice: room.choices[session.vote] });
    render();
    // A long conversation may continue below the note. Keep keyboard focus in view.
    timeline.querySelector("summary")?.focus();
  });
  return form;
}

function note(room, vote) {
  const disclosure = el("details", { className: "group-note", "data-testid": "marketing-note" });
  disclosure.append(el("summary", { text: ui.sharedNote }), el("p", { text: room.notes[vote] }));
  return disclosure;
}

function render() {
  const room = rooms[current];
  const members = roomMembers[current];
  const session = state.get(current);
  for (const label of roomLabels) label.textContent = room.title;
  for (const button of scenarioButtons) button.setAttribute("aria-pressed", String(button.dataset.scenario === current));
  const humans = members.filter((key) => people[key].friend).length;
  detail.textContent = fill(humans === 1 ? ui.detailOne : ui.detailMany, { friends: humans, ai: members.length - humans });
  if (current === invitedRoom) detail.textContent += ui.previewInvite;
  memberList.replaceChildren(...members.map((key) => {
    const person = people[key];
    const row = el("div", { className: "member" });
    const label = el("div");
    label.append(el("b", { text: person.name }), el("small", { text: person.role }));
    row.append(avatar(person), label);
    return row;
  }));
  timeline.replaceChildren(...room.messages.map(bubble), poll(room, session));
  if (session.vote !== null) timeline.append(note(room, session.vote));
  timeline.append(...session.messages.map(bubble));
  messageField.placeholder = fill(ui.messagePlaceholder, { title: room.title });
  messageField.value = session.draft;
  sendButton.disabled = !session.draft.trim();
}

for (const button of scenarioButtons) {
  button.addEventListener("click", () => {
    if (current === button.dataset.scenario) return;
    current = button.dataset.scenario;
    render();
    timeline.scrollTop = 0;
    chatStatus.textContent = fill(ui.opened, { title: rooms[current].title });
  });
}

messageField.addEventListener("input", () => {
  state.get(current).draft = messageField.value;
  sendButton.disabled = !messageField.value.trim();
});

composer.addEventListener("submit", (event) => {
  event.preventDefault();
  const message = messageField.value.trim();
  if (!message) return;
  const session = state.get(current);
  session.messages.push(["you", message]);
  if (session.messages.length === 1) session.messages.push(rooms[current].followup);
  session.draft = "";
  render();
  messageField.focus({ preventScroll: true });
  timeline.scrollTop = timeline.scrollHeight;
  chatStatus.textContent = ui.demoSent;
});

document.querySelector("[data-invite]").addEventListener("click", () => {
  const url = new URL(location.href);
  url.search = "";
  url.searchParams.set("demo", current);
  url.searchParams.set("invited", "1");
  url.hash = "demo";
  invitation.value = url.href;
  copyStatus.textContent = "";
  inviteDialog.showModal();
});

document.querySelector("[data-copy-invite]").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(invitation.value);
    copyStatus.textContent = ui.linkCopied;
  } catch {
    invitation.select();
    copyStatus.textContent = ui.selectCopy;
  }
});

const filmDialog = document.querySelector("[data-film-dialog]");
const film = document.querySelector("[data-film-video]");
for (const trigger of document.querySelectorAll("[data-film]")) {
  trigger.addEventListener("click", (event) => {
    if (typeof filmDialog.showModal !== "function") return;
    event.preventDefault();
    filmDialog.showModal();
    film.play().catch(() => {});
  });
}
filmDialog.addEventListener("close", () => film.pause());

const installDialog = document.querySelector("[data-install-dialog]");
const installStage = installDialog.querySelector("[data-install-stage]");
const installSteps = installDialog.querySelectorAll("[data-install-step]");
const installPanels = installDialog.querySelectorAll("[data-install-panel]");

function showInstallStep(step) {
  installStage.dataset.step = step;
  for (const button of installSteps) {
    button.setAttribute("aria-expanded", String(button.dataset.installStep === step));
  }
  for (const panel of installPanels) {
    panel.hidden = panel.dataset.installPanel !== step;
  }
}

for (const trigger of document.querySelectorAll("[data-install]")) {
  trigger.addEventListener("click", (event) => {
    if (typeof installDialog.showModal !== "function" || event.defaultPrevented ||
        event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    showInstallStep("zip");
    installDialog.showModal();
  });
}
for (const button of installSteps) {
  button.addEventListener("click", () => showInstallStep(button.dataset.installStep));
}

render();
const art = document.querySelector("[data-table]");
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
if ("IntersectionObserver" in window && !navigator.connection?.saveData && !reduced.matches) {
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      observer.disconnect();
      import("./table.js").then(({ mountTable }) => mountTable(art, document.querySelector("[data-motion]"), ui.motion)).catch(() => {});
    }
  }, { rootMargin: "100px" });
  observer.observe(art);
}
