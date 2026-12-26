<!--
  The phones' Ryhmät tab: a tap opens the list as any tab does, holding it offers the groups opened
  last (#lib/groups/recentgroups.ts), the latest nearest the finger, as pills with their photos (NavMenu).
-->
<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { onMount, tick } from "svelte";
  import type { GroupSummary } from "#shared/api.ts";
  import NavMenu from "./NavMenu.svelte";
  import { api } from "#lib/api.ts";
  import { cached, cacheEpoch, keep } from "#lib/cache.ts";
  import { groupSort, recentGroups } from "#lib/groups/recentgroups.ts";
  import { defaultSort, type GroupSort, sortGroups } from "#lib/groups/groupsort.ts";
  import { menuGroups } from "#lib/groups/recentgroups-core.ts";
  import { session } from "#lib/session.svelte.ts";
  import { intlLocale, T } from "#lib/i18n.svelte.ts";

  let {
    open,
    active,
    current,
    class: classes,
    shortcut,
    onopen,
    onclose,
    onpick,
  }: {
    open: boolean;
    active: boolean;
    current: (href: string) => boolean;
    class: ClassValue;
    shortcut?: string;
    onopen: () => void;
    onclose: () => void;
    onpick: (e: MouseEvent, href: string) => void;
  } = $props();

  const FRESH_MS = 60_000; // asked again on a press only after this
  let groups = $state.raw<GroupSummary[]>([]);
  let recent = $state.raw<string[]>([]);
  let chosenSort = $state<GroupSort | null>(null);
  const sort = $derived(chosenSort ?? defaultSort(groups));
  let askedAt = -Infinity;

  async function refresh() {
    recent = recentGroups();
    chosenSort = groupSort();
    const kept = cached<GroupSummary[]>("groups");
    groups = kept ?? [];
    if (!session.me || session.local || (kept && performance.now() - askedAt < FRESH_MS)) return;
    askedAt = performance.now();
    const epoch = cacheEpoch();
    try {
      const answer = (await api.groups()).groups;
      if (epoch === cacheEpoch()) groups = keep("groups", answer);
    } catch {
      askedAt = -Infinity; // the next press asks again; the tap works anyway
    }
  }
  // Ready before the first hold, once signed in (after the layout has forgotten the last account's
  // answers). Wide screens have no tab bar to hold.
  let narrow = $state(false);
  onMount(() => void (narrow = matchMedia("(width < 40rem)").matches));
  const signedIn = $derived(!!session.me && !session.local);
  $effect(() => {
    if (narrow && signedIn) void tick().then(refresh);
  });

  // Drawn from the top down, so the latest is last: nearest the finger.
  const shown = $derived(menuGroups(sortGroups(groups, sort, recent, intlLocale()), recent).reverse());
  const items = $derived(shown.map((g) => ({ href: `/groups/${g.id}`, label: g.name, group: g })));

  function onpress() {
    void refresh();
    // into the browser's cache while the finger holds, so the pills open with their photos
    for (const g of shown) if (g.photo) new Image().src = `/api/groups/${g.id}/photo`;
  }
</script>

<NavMenu name="groups" placement="tab" label={T.layout.nav.groups} icon="users" href="/groups" class={classes} {open} {active} {items} {current} {shortcut} {onpress} {onopen} {onclose} {onpick} />
