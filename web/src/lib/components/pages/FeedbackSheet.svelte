<!--
  Asetukset → Ilmoita ongelmasta: a problem or an idea for the admins, and how to reach the
  maintainer directly for what is urgent or about one's own data. Who sent it isn't shown to them, and
  the technical details sent are exactly the text shown here. What was typed stays if the sheet is
  closed. Errors show inside, since toasts are under the dialog.
-->
<script lang="ts">
  import type { Config, FeedbackRequest, SiteContact } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { standalone } from "#lib/app/install.svelte.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import Sheet from "#lib/components/ui/Sheet.svelte";
  import { isoDay } from "#lib/format.ts";
  import { LANGUAGE_NAMES, lang, T } from "#lib/i18n.svelte.ts";
  import { session } from "#lib/session.svelte.ts";

  let { open, ondismiss, version }: { open: boolean; ondismiss: () => void; version: Config["version"] } = $props();

  const KINDS = ["problem", "idea"] as const;
  const MAX = 1000; // FEEDBACK_MAX in src/services/feedback.ts
  /** How to report a security hole privately (static/.well-known/security.txt names the same policy). */
  const SECURITY_URL = "https://github.com/leevilaukka/blakkiskili/blob/main/SECURITY.md";
  const id = $props.id();
  const t = $derived(T.settings.feedback);

  let kind = $state<FeedbackRequest["kind"]>("problem");
  let message = $state("");
  let withDetails = $state(true);
  let busy = $state(false);
  let sent = $state(false);
  let error = $state("");

  let contact = $state<SiteContact | null>(null);
  let contactFailed = $state(false);

  /** Read when the sheet opens: the window may have changed size since. */
  let details = $state("");
  const describe = () =>
    [
      version && `${t.detail_names.version}: ${version.date ? `${isoDay(version.date)} (${version.commit.slice(0, 7)})` : version.commit.slice(0, 7)}`,
      `${t.detail_names.browser}: ${navigator.userAgent.slice(0, 300)}`,
      `${t.detail_names.screen}: ${innerWidth} × ${innerHeight}`,
      `${t.detail_names.language}: ${LANGUAGE_NAMES[lang.current]}`,
      `${t.detail_names.opened}: ${session.miniApp ? t.opened.telegram : standalone() ? t.opened.app : t.opened.browser}`,
    ]
      .filter(Boolean)
      .join("\n");

  // The dialog would focus its first field, and a phone's keyboard would cover the rest.
  let heading = $state<HTMLElement>();
  $effect(() => {
    if (!open) return;
    heading?.focus();
    heading?.closest("dialog")?.scrollTo(0, 0);
  });
  // An effect of its own: the version may arrive while someone types, which must not move the focus.
  $effect(() => {
    if (open) details = describe();
  });
  $effect(() => {
    if (!open || contact) return;
    contactFailed = false;
    api.contact().then((c) => (contact = c), () => (contactFailed = true));
  });

  function dismiss() {
    ondismiss();
    error = "";
  }

  async function send(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = "";
    try {
      await api.sendFeedback({ kind, message, details: kind === "problem" && withDetails ? details : null });
      message = "";
      sent = true;
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }
</script>

<Sheet {open} ondismiss={dismiss} labelledby="{id}-title">
  <div class="px-5 pt-3 pb-5 min-[40rem]:pt-5">
    <h2 id="{id}-title" class="mt-0 mb-3 outline-none" tabindex="-1" bind:this={heading}>{t.sheet_title}</h2>

    {#if session.local}
      <p class="mt-0 mb-4 text-secondary">{t.local}</p>
    {:else if sent}
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3" role="status">
        <p class="m-0"><Icon name="check" /> {t.sent}</p>
        <button class="btn btn-sm" type="button" onclick={() => (sent = false)}>{t.another}</button>
      </div>
    {:else}
      <form class="mb-5 grid gap-4" onsubmit={send}>
        <fieldset>
          <legend class="mb-2 font-semibold">{t.kind}</legend>
          <div class="grid grid-cols-2 gap-2">
            {#each KINDS as k (k)}
              <label class="flex cursor-pointer items-center gap-2 rounded-(--radius-control) border border-line bg-raised px-2.5 py-2 has-checked:border-accent">
                <input type="radio" name="{id}-kind" value={k} bind:group={kind} />
                {t.kinds[k]}
              </label>
            {/each}
          </div>
        </fieldset>
        <label class="grid gap-1.25">
          <span class="font-semibold">{t.labels[kind]}</span>
          <textarea rows="5" maxlength={MAX} bind:value={message} placeholder={t.placeholders[kind]} aria-describedby="{id}-note" required></textarea>
        </label>
        {#if kind === "problem"}
          <div class="grid gap-1.25">
            <label class="flex items-center gap-2.5"><input type="checkbox" bind:checked={withDetails} aria-describedby="{id}-details" /> {t.details}</label>
            {#if withDetails}
              <div id="{id}-details" class="text-sm text-secondary">
                {t.details_text}
                <p class="mt-1.25 mb-0 rounded-sm bg-surface-2 p-2.5 wrap-anywhere whitespace-pre-wrap">{details}</p>
              </div>
            {/if}
          </div>
        {/if}
        <p id="{id}-note" class="m-0 text-sm text-secondary">{t.note}</p>
        {#if error}<p class="m-0 text-danger" role="alert">{error}</p>{/if}
        <button class="btn btn-primary justify-self-start" type="submit" disabled={busy || !message.trim()}><Icon name="send" /> {t.send}</button>
      </form>
    {/if}

    <section class="border-t border-line-soft pt-4" aria-labelledby="{id}-contact">
      <h3 id="{id}-contact" class="mt-0 mb-2 text-base font-semibold">{t.contact_title}</h3>
      <p class="mt-0 mb-2 text-sm text-secondary"><strong class="text-fg">{t.urgent_title}.</strong> {t.urgent} {t.emergency}</p>
      <p class="mt-0 mb-3 text-sm text-secondary"><strong class="text-fg">{t.privacy_title}.</strong> {t.privacy}</p>
      <ul class="m-0 grid gap-1.5" aria-live="polite">
        {#if contact?.email}<li>{t.email}: <a class="wrap-anywhere" href="mailto:{contact.email}">{contact.email}</a></li>{/if}
        {#if contact?.telegram}<li>Telegram: <a href="https://t.me/{contact.telegram}" target="_blank" rel="noopener">@{contact.telegram}</a></li>{/if}
        {#if contactFailed}<li>{t.contact_failed}</li>{:else if contact && !contact.email && !contact.telegram}<li>{t.contact_none}</li>{/if}
        <li><a href={SECURITY_URL} target="_blank" rel="noopener">{t.security_link}</a></li>
        <li><a href="/privacy">{t.privacy_link}</a></li>
      </ul>
    </section>

    <div class="mt-4 flex justify-end">
      <button class="btn" type="button" onclick={dismiss}>{T.parts.close}</button>
    </div>
  </div>
</Sheet>
