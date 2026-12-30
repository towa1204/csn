const dashboard = document.querySelector("#dashboard");
const feedback = document.querySelector("#dashboard-feedback");
const loadError = document.querySelector("#load-error");
const loadFeedback = document.querySelector("#load-feedback");
const loading = document.querySelector("#loading");
const webhookTotal = document.querySelector("#webhook-total");
const webhookList = document.querySelector("#webhooks");
const webhookTemplate = document.querySelector("#webhook-template");
const empty = document.querySelector("#empty");
const emptyHelp = document.querySelector("#empty-help");
const destinations = document.querySelector("#destinations");
const destinationEmpty = document.querySelector("#destination-empty");
const newWebhook = document.querySelector("#new-webhook");
const newDestination = document.querySelector("#new-destination");
const refresh = document.querySelector("#refresh");
const webhookDialog = document.querySelector("#webhook-dialog");
const webhookForm = document.querySelector("#webhook-form");
const webhookFormFeedback = document.querySelector("#webhook-form-feedback");
const webhookDestination = document.querySelector("#webhook-destination");
const purposeField = document.querySelector("#purpose");
const existingDetails = document.querySelector("#existing-details");
const existingId = document.querySelector("#existing-id");
const destinationDialog = document.querySelector("#destination-dialog");
const destinationForm = document.querySelector("#destination-form");
const destinationFormFeedback = document.querySelector("#destination-form-feedback");
const discordToggle = document.querySelector("#enable-discord");
const xToggle = document.querySelector("#enable-x");
const discordFields = document.querySelector("#discord-fields");
const xFields = document.querySelector("#x-fields");
const runDialog = document.querySelector("#run-dialog");
const runPurpose = document.querySelector("#run-purpose");
const runFeedback = document.querySelector("#run-feedback");
const confirmRun = document.querySelector("#confirm-run");
const deleteDialog = document.querySelector("#delete-dialog");
const deleteId = document.querySelector("#delete-id");
const deleteFeedback = document.querySelector("#delete-feedback");
const confirmDelete = document.querySelector("#confirm-delete");
const dialogs = [webhookDialog, destinationDialog, runDialog, deleteDialog];
const dateFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "short",
  timeStyle: "short",
});

let webhooks = [];
let destinationSets = [];
let legacyConfigured = false;
let editingId = null;
let pendingRun = null;
let pendingDeletion = null;
let busy = false;

function showMessage(element, message, isError = false) {
  element.textContent = message;
  element.dataset.error = String(isError);
}

function showLoadError(message) {
  dashboard.hidden = true;
  loadError.hidden = false;
  showMessage(loadFeedback, message, true);
}

async function request(path, { method = "GET", body } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    redirect: "manual",
  });
  if (response.type === "opaqueredirect" || response.status === 401) {
    for (const dialog of dialogs) if (dialog.open) dialog.close();
    showLoadError("セッションが切れました。もう一度ログインしてください。");
    throw new Error("Cloudflare Access のログインが必要です。");
  }
  if (!response.ok) {
    const detail = await response.text();
    const messages = {
      "Destination name is required (up to 80 characters)": "設定名を80文字以内で入力してください。",
      "Configure at least one destination": "Discord または X を少なくとも1つ設定してください。",
      "Destination name is already in use": "同じ名前の接続先がすでにあります。",
      "Enter a valid Discord webhook URL": "Discord の Webhook URL を確認してください。",
      "All four X API credentials are required": "X の認証情報を4項目すべて入力してください。",
      "Webhook purpose is required (up to 300 characters)": "用途を300文字以内で入力してください。",
      "Select an existing destination set": "登録済みの接続先を選んでください。",
      "Invalid webhookId format": "Webhook ID の形式を確認してください。",
      "Webhook ID was not found": "Webhook が見つかりません。画面を更新してください。",
      "Webhook has no notification destination": "Webhook の接続先を設定してください。",
      "Destination credential storage is not configured": "Worker の接続先保存設定を確認してください。",
    };
    if (Object.hasOwn(messages, detail)) throw new Error(messages[detail]);
    if (response.status === 403) throw new Error("管理画面へのアクセスが許可されていません。");
    throw new Error(`リクエストに失敗しました (HTTP ${response.status})。`);
  }
  return response.status === 204 ? null : response.json();
}

function setBusy(value) {
  busy = value;
  dashboard.setAttribute("aria-busy", String(value));
  refresh.disabled = value;
  newDestination.disabled = value;
  newWebhook.disabled = value || destinationSets.length === 0;
  for (const button of document.querySelectorAll(".edit, .remove, .run, dialog button")) {
    button.disabled = value || button.hasAttribute("data-unconfigured");
  }
}

async function runAction(output, action) {
  if (busy) return;
  setBusy(true);
  showMessage(output, "");
  try {
    await action();
  } catch (error) {
    showMessage(output, error.message, true);
  } finally {
    setBusy(false);
  }
}

function formatDate(timestamp) {
  return timestamp === null ? "—" : dateFormat.format(timestamp);
}

function renderWebhooks() {
  webhookTotal.textContent = `${webhooks.length}件`;
  empty.hidden = webhooks.length > 0;
  emptyHelp.textContent = destinationSets.length > 0
    ? "「Webhook を登録」から用途と接続先を設定できます。"
    : "先に接続先設定を作成してください。";
  webhookList.replaceChildren();
  const setById = new Map(destinationSets.map((set) => [set.id, set]));

  for (const webhook of webhooks) {
    const item = webhookTemplate.content.cloneNode(true);
    const label = webhook.purpose ?? "用途未設定";
    const connection = setById.get(webhook.destinationId);
    item.querySelector(".webhook-purpose").textContent = label;
    item.querySelector(".webhook-id").textContent = webhook.id;
    item.querySelector(".connection-name").textContent = connection?.name ??
      (legacyConfigured ? "従来の通知先" : "未設定");

    const received = item.querySelector(".receive-state");
    const receivedData = webhook.lastReceivedAt !== null;
    received.textContent = receivedData ? "受信済み" : "受信待ち";
    received.dataset.active = String(receivedData);
    const url = item.querySelector(".webhook-url");
    url.value = webhook.webhookUrl;
    item.querySelector(".copy").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(url.value);
        showMessage(feedback, "Webhook URL をコピーしました。");
      } catch {
        url.select();
        showMessage(feedback, "URL を選択しました。コピーして貼り付けてください。");
      }
    });

    item.querySelector(".page-count").textContent = `${webhook.pageCount} 件`;
    item.querySelector(".last-received").textContent = formatDate(webhook.lastReceivedAt);
    item.querySelector(".discord-last-sent").textContent = formatDate(webhook.discordLastSentAt);
    item.querySelector(".x-last-sent").textContent = formatDate(webhook.xLastSentAt);

    item.querySelector(".edit").addEventListener("click", () => openWebhook(webhook));
    const run = item.querySelector(".run");
    const configured = connection || (webhook.destinationId === null && legacyConfigured);
    run.setAttribute("aria-label", `${label}（${webhook.id}）を今すぐ実行`);
    if (!configured) {
      run.disabled = true;
      run.setAttribute("data-unconfigured", "");
      run.title = "先に接続先を設定してください";
    }
    run.addEventListener("click", () => {
      pendingRun = { webhook, row: run.closest(".webhook"), button: run };
      runPurpose.textContent = label;
      showMessage(runFeedback, "");
      runDialog.showModal();
    });
    const remove = item.querySelector(".remove");
    remove.setAttribute("aria-label", `${label}（${webhook.id}）を削除`);
    remove.addEventListener("click", () => {
      pendingDeletion = webhook.id;
      deleteId.textContent = webhook.id;
      showMessage(deleteFeedback, "", true);
      deleteDialog.showModal();
    });
    webhookList.append(item);
  }
}

function renderDestinations() {
  destinationEmpty.hidden = destinationSets.length > 0;
  destinations.replaceChildren();
  for (const destination of destinationSets) {
    const item = document.createElement("li");
    const name = document.createElement("span");
    const channels = document.createElement("span");
    name.textContent = destination.name;
    channels.className = "destination-channels";
    channels.textContent = [
      destination.discord && "Discord",
      destination.x && "X",
    ].filter(Boolean).join(" / ");
    item.append(name, channels);
    destinations.append(item);
  }
}

async function loadDashboard() {
  const data = await request("/api/admin/status");
  webhooks = data.webhooks;
  destinationSets = data.destinationSets;
  legacyConfigured = data.destinations.some((entry) => entry.configured);
  renderDestinations();
  renderWebhooks();
}

function openWebhook(webhook) {
  if (destinationSets.length === 0) {
    openDestination();
    return;
  }
  editingId = webhook?.id ?? null;
  document.querySelector("#webhook-dialog-heading").textContent = editingId
    ? "Webhook 設定を編集"
    : "Webhook を登録";
  existingDetails.hidden = Boolean(editingId);
  existingDetails.open = false;
  existingId.value = "";
  purposeField.value = webhook?.purpose ?? "";
  webhookDestination.replaceChildren(new Option("接続先を選択", ""));
  for (const set of destinationSets) {
    webhookDestination.add(new Option(set.name, set.id));
  }
  webhookDestination.value = webhook?.destinationId ?? "";
  showMessage(webhookFormFeedback, "", true);
  webhookDialog.showModal();
}

function syncChannels() {
  for (const [toggle, fields] of [[discordToggle, discordFields], [xToggle, xFields]]) {
    fields.hidden = !toggle.checked;
    fields.disabled = !toggle.checked;
  }
}

function openDestination() {
  destinationForm.reset();
  syncChannels();
  showMessage(destinationFormFeedback, "", true);
  destinationDialog.showModal();
}

for (const dialog of dialogs) {
  dialog.querySelector(".cancel")?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });
}

newWebhook.addEventListener("click", () => openWebhook());
newDestination.addEventListener("click", openDestination);
discordToggle.addEventListener("change", syncChannels);
xToggle.addEventListener("change", syncChannels);

destinationForm.addEventListener("submit", (event) => {
  event.preventDefault();
  runAction(destinationFormFeedback, async () => {
    if (!discordToggle.checked && !xToggle.checked) {
      throw new Error("Discord または X を少なくとも1つ設定してください。");
    }
    const fields = new FormData(destinationForm);
    const body = { name: fields.get("name") };
    if (discordToggle.checked) body.discord = { webhookUrl: fields.get("webhookUrl") };
    if (xToggle.checked) {
      body.x = {
        apiKey: fields.get("apiKey"),
        apiKeySecret: fields.get("apiKeySecret"),
        accessToken: fields.get("accessToken"),
        accessTokenSecret: fields.get("accessTokenSecret"),
      };
    }
    const destination = await request("/api/admin/destinations", { method: "POST", body });
    destinationSets.push(destination);
    destinationSets.sort((a, b) => a.name.localeCompare(b.name, "ja"));
    destinationForm.reset();
    syncChannels();
    destinationDialog.close();
    renderDestinations();
    renderWebhooks();
    showMessage(feedback, "接続先設定を作成しました。Webhook の登録時に選択できます。");
  });
});

webhookForm.addEventListener("submit", (event) => {
  event.preventDefault();
  runAction(webhookFormFeedback, async () => {
    const body = {
      purpose: purposeField.value.trim(),
      destinationId: webhookDestination.value,
    };
    if (editingId) {
      const id = editingId;
      await request(`/api/admin/webhooks/${encodeURIComponent(id)}`, { method: "PATCH", body });
      webhooks = webhooks.map((webhook) => {
        if (webhook.id !== id) return webhook;
        const changed = webhook.destinationId !== body.destinationId;
        return {
          ...webhook,
          ...body,
          discordLastSentAt: changed ? null : webhook.discordLastSentAt,
          xLastSentAt: changed ? null : webhook.xLastSentAt,
        };
      });
      showMessage(feedback, "Webhook 設定を更新しました。");
    } else {
      if (existingDetails.open) {
        body.webhookId = existingId.value.trim();
        if (!body.webhookId) throw new Error("引き継ぐ Webhook ID を入力してください。");
      }
      const result = await request("/api/admin/webhooks", { method: "POST", body });
      if (result.status === "registered") {
        webhooks.unshift({
          id: result.webhookId,
          webhookUrl: result.webhookUrl,
          purpose: body.purpose,
          destinationId: body.destinationId,
          pageCount: 0,
          lastReceivedAt: null,
          discordLastSentAt: null,
          xLastSentAt: null,
        });
        showMessage(feedback, "Webhook URL を登録しました。");
      } else {
        await loadDashboard();
        showMessage(feedback, "この ID は登録済みです。「設定を編集」から変更できます。");
      }
    }
    webhookDialog.close();
    renderWebhooks();
    requestAnimationFrame(() => refresh.focus());
  });
});

refresh.addEventListener("click", () => runAction(feedback, async () => {
  await loadDashboard();
  showMessage(feedback, "受信状況を更新しました。");
}));

runDialog.addEventListener("close", () => {
  pendingRun = null;
});
confirmRun.addEventListener("click", () => {
  if (!pendingRun) return;
  const { webhook, row, button } = pendingRun;
  runAction(runFeedback, async () => {
    showMessage(runFeedback, "実行中…");
    const { deliveries } = await request(
      `/api/admin/webhooks/${encodeURIComponent(webhook.id)}/run`,
      { method: "POST" },
    );
    const summary = [];
    for (const delivery of deliveries) {
      if (delivery.status === "sent") {
        if (delivery.sentAt !== null) {
          if (delivery.service === "Discord") {
            webhook.discordLastSentAt = delivery.sentAt;
            row.querySelector(".discord-last-sent").textContent = formatDate(delivery.sentAt);
          } else {
            webhook.xLastSentAt = delivery.sentAt;
            row.querySelector(".x-last-sent").textContent = formatDate(delivery.sentAt);
          }
        }
        summary.push(`${delivery.service}：${delivery.pageCount}件送信`);
      } else {
        const label = {
          empty: "未送信の更新なし",
          skipped: "処理済み、または実行中",
          failed: "送信処理に失敗",
        }[delivery.status];
        summary.push(`${delivery.service}：${label}`);
      }
    }
    runDialog.close();
    showMessage(
      row.querySelector(".run-result"),
      summary.join("\n"),
      deliveries.some((delivery) => delivery.status === "failed"),
    );
    requestAnimationFrame(() => button.focus());
  });
});

deleteDialog.addEventListener("close", () => {
  pendingDeletion = null;
});
confirmDelete.addEventListener("click", () => {
  if (!pendingDeletion) return;
  const id = pendingDeletion;
  runAction(deleteFeedback, async () => {
    await request(`/api/admin/webhooks/${encodeURIComponent(id)}`, { method: "DELETE" });
    webhooks = webhooks.filter((webhook) => webhook.id !== id);
    deleteDialog.close();
    renderWebhooks();
    showMessage(feedback, "Webhook を削除しました。");
    requestAnimationFrame(() => refresh.focus());
  });
});

try {
  await loadDashboard();
  setBusy(false);
  dashboard.hidden = false;
} catch (error) {
  if (loadError.hidden) showLoadError(error.message);
} finally {
  loading.hidden = true;
}
