<script lang="ts">
  import LanguageLinks from "#lib/components/ui/LanguageLinks.svelte";
  import Loading from "#lib/components/ui/Loading.svelte";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import type { JamPreview } from "#shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { dayClock } from "#lib/format.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { setMoving } from "#lib/local/migrate.ts";
  import { keepJam, keptJam, rememberReturn, session } from "#lib/session.svelte.ts";

  // A pikakutsu link is /liity/<code>: in the path, so the server can give link previews the
  // group's card (api/og.ts). The code waits in sessionStorage while someone signs in first, and
  // the sign-in page sends them back here.
  let code = $state<string | null>(null);
  let preview = $state<JamPreview | null>(null);
  let error = $state("");
  let busy = $state(false);
  // Groups always need an account: signed in on the server, one button; otherwise sign in or sign
  // up first (a local account is moved online on the way) and come back here to join.
  const signedIn = $derived(!!session.me && !session.local);

  onMount(async () => {
    code = page.params.code ?? keptJam();
    keepJam(code);
    if (!code) return goto("/groups", { replaceState: true });
    try {
      preview = await api.jamPreview(code);
    } catch (e) {
      keepJam(null);
      error = errorText(e);
    }
  });

  async function joined(id: string) {
    keepJam(null);
    goto(`/groups/${id}`, { replaceState: true });
  }

  async function join() {
    if (!code) return;
    busy = true;
    error = "";
    try {
      await joined((await api.jamJoin(code)).id);
    } catch (e) {
      if (e instanceof ApiError && e.code === "already_member" && preview?.groupId) return joined(preview.groupId);
      error = errorText(e);
      busy = false;
    }
  }

  function signInFirst() {
    rememberReturn(`/liity/${code}`);
    if (session.local) setMoving(true);
    goto("/login");
  }
</script>

<svelte:head><title>{T.pages.jam.title} · Bläkkiskili</title></svelte:head>

<main class="page">
  <div class="mx-auto max-w-[30rem] pt-6">
    <!-- the first page of the site for someone invited; an account has its own language -->
    {#if !session.me}<LanguageLinks class="mb-2 justify-center" />{/if}
    {#if preview}
      <section class="card card-panel text-center">
        <span class="mx-auto mb-3 grid size-14 place-items-center rounded-full bg-brand-4 text-white [&_svg]:size-7" aria-hidden="true"><Icon name="users" /></span>
        <p class="m-0 text-secondary">{fill(T.pages.jam.invites, { name: preview.startedBy })}</p>
        <h1 class="my-1.5 wrap-anywhere">{preview.groupName}</h1>
        {#if preview.event}
          <p class="mt-0 mb-1.5 flex items-center justify-center gap-2 font-bold"><Icon name="calendar" /> {dayClock(preview.event.from, Date.now())} – {dayClock(preview.event.to, Date.now())}</p>
        {/if}
        <p class="m-0 text-secondary">{T.pages.jam.members(preview.memberCount)}{preview.expiresAt === null ? "" : ` · ${fill(T.pages.jam.valid, { until: dayClock(preview.expiresAt, Date.now()) })}`}</p>
        <p class="mt-3 mb-0 text-sm text-secondary">{T.pages.jam.shared}</p>
      </section>

      {#if preview.member}
        <div class="mt-4 grid">
          <a class="btn btn-primary justify-center" href="/groups/{preview.groupId}">{T.pages.jam.member}</a>
        </div>
      {:else if preview.full}
        <p class="card card-panel mt-4 mb-0 text-center" role="status">{T.pages.jam.full}</p>
      {:else if signedIn}
        <div class="mt-4 grid">
          <button class="btn btn-primary justify-center" disabled={busy} onclick={join}><Icon name="plus" /> {T.pages.jam.join}</button>
        </div>
      {:else}
        <section class="card card-panel mt-4">
          <h2 class="mt-0">{T.pages.jam.with_account}</h2>
          <p class="text-secondary">
            {#if session.local}
              {T.pages.jam.needs_account_local}
            {:else}
              {T.pages.jam.needs_account}
            {/if}
          </p>
          <button class="btn btn-primary w-full justify-center" onclick={signInFirst}><Icon name="login" /> {T.pages.jam.sign_in}</button>
        </section>
      {/if}
    {:else if !error}
      <Loading text={T.loading.invite} />
    {/if}
    {#if error}
      <ErrorToast message={error} />
      <a class="btn" href="/">{T.pages.jam.home}</a>
    {/if}
  </div>
</main>
