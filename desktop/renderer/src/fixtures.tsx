import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ReactElement, ReactNode } from "react";
import "./app.css";
import "./fixtures.css";
import { SECTION_ORDER, type FixtureEntry, type FixtureSection, type FixtureIndexEntry, type FixtureRoute } from "./fixtures/types.js";

const sections = Object.values(import.meta.glob<{ section: FixtureSection }>("./fixtures/sections/*.tsx", { eager: true })).map((module) => module.section);
const sectionRank = (id: string): number => {
  const index = SECTION_ORDER.indexOf(id);
  return index < 0 ? SECTION_ORDER.length : index;
};
const catalog: FixtureSection[] = sections.sort((a, b) => sectionRank(a.id) - sectionRank(b.id) || a.id.localeCompare(b.id));

const fixtureIndex: FixtureIndexEntry[] = catalog.flatMap((section) =>
  section.fixtures.map((fixture) => ({
    component: section.component,
    files: section.files,
    section: section.id,
    id: fixture.id,
    title: fixture.title,
    path: `${section.id}/${fixture.id}`,
    hash: `#${section.id}/${fixture.id}`,
    shot: `?shot=${section.id}/${fixture.id}`,
  })),
);

Object.assign(window, { __FIXTURES__: fixtureIndex });

function parsePath(path: string, shot: boolean): FixtureRoute {
  const clean = path.replace(/^[/#]+/, "").trim();
  if (!clean) return { shot, sectionId: null, fixtureId: null };
  const [sectionId, fixtureId] = clean.split("/");
  return { shot, sectionId: sectionId || null, fixtureId: fixtureId || null };
}

function readRoute(): FixtureRoute {
  const shot = new URLSearchParams(window.location.search).get("shot");
  if (shot) return parsePath(shot, true);
  return parsePath(window.location.hash, false);
}

function haystack(section: FixtureSection, fixture?: FixtureEntry): string {
  return [section.id, section.title, section.component, ...section.files, fixture?.id, fixture?.title, fixture?.note]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function sectionQueryMatch(section: FixtureSection, query: string): boolean {
  return haystack(section).includes(query);
}

function fixtureQueryMatch(section: FixtureSection, fixture: FixtureEntry, query: string): boolean {
  return sectionQueryMatch(section, query) || haystack(section, fixture).includes(query);
}

function FixtureView(props: {
  section: FixtureSection;
  fixture: FixtureEntry;
}): ReactElement {
  const path = `${props.section.id}/${props.fixture.id}`;
  return (
    <figure className="fixture" data-fixture={path} id={`fixture-${props.section.id}-${props.fixture.id}`}>
      <figcaption>
        {props.fixture.title}
        {props.fixture.note ? <span>{props.fixture.note}</span> : null}
      </figcaption>
      <div
        className={`fixture-frame${props.fixture.frame ? ` fixture-frame-${props.fixture.frame}` : ""}`}
        data-theme={props.fixture.theme}
        style={props.fixture.width ? { width: props.fixture.width } : undefined}
      >
        {props.fixture.render()}
      </div>
    </figure>
  );
}

function FixtureGroup(props: { section: FixtureSection; fixtures: FixtureEntry[] }): ReactElement {
  return (
    <div className="fixture-stack">
      {props.fixtures.map((fixture) => (
        <FixtureView key={`${props.section.id}/${fixture.id}`} section={props.section} fixture={fixture} />
      ))}
    </div>
  );
}

function FixturesApp(): ReactElement {
  const filterRef = useRef<HTMLInputElement>(null);
  const [route, setRoute] = useState<FixtureRoute>(readRoute);
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();

  useEffect(() => {
    const sync = () => setRoute(readRoute());
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("is-shot", route.shot);
    return () => document.documentElement.classList.remove("is-shot");
  }, [route.shot]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "/" && !typing) {
        event.preventDefault();
        filterRef.current?.focus();
        filterRef.current?.select();
      }
      if (event.key === "Escape" && document.activeElement === filterRef.current) {
        setQuery("");
        filterRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const visibleSections = useMemo(() => {
    return catalog
      .map((section) => ({
        ...section,
        fixtures: normalizedQuery
          ? section.fixtures.filter((fixture) => fixtureQueryMatch(section, fixture, normalizedQuery))
          : section.fixtures,
      }))
      .filter((section) => section.fixtures.length > 0);
  }, [normalizedQuery]);

  const selectedSection = catalog.find((section) => section.id === route.sectionId) ?? null;
  const selectedFixture = selectedSection?.fixtures.find((fixture) => fixture.id === route.fixtureId) ?? null;
  const selectedSectionVisible = visibleSections.find((section) => section.id === route.sectionId) ?? null;
  const selectedFixtureVisible = selectedSectionVisible?.fixtures.find((fixture) => fixture.id === route.fixtureId) ?? null;

  useEffect(() => {
    if (selectedFixture && selectedSection) {
      document.title = `${selectedFixture.title} · ${selectedSection.title}`;
    } else if (selectedSection) {
      document.title = `${selectedSection.title} · fixtures`;
    } else {
      document.title = "ctx Desktop · UI fixtures";
    }
  }, [selectedFixture, selectedSection]);

  function go(sectionId: string | null, fixtureId: string | null = null) {
    const url = new URL(window.location.href);
    url.searchParams.delete("shot");
    url.hash = sectionId ? (fixtureId ? `${sectionId}/${fixtureId}` : sectionId) : "";
    history.pushState(null, "", `${url.pathname}${url.search}${url.hash}`);
    setRoute(readRoute());
  }

  let canvas: ReactNode;
  let canvasTitle = "UI fixtures";
  let canvasNote: ReactNode = (
    <>
      Pick a component, or filter. Deep link <code>#component/state</code>
      {" · "}
      chrome-less capture <code>?shot=component/state</code>.
    </>
  );
  let isolated = false;

  if (route.shot && selectedSection && selectedFixture) {
    isolated = true;
    canvasTitle = selectedFixture.title;
    canvas = <FixtureView section={selectedSection} fixture={selectedFixture} />;
  } else if (selectedFixtureVisible && selectedSectionVisible) {
    isolated = true;
    canvasTitle = `${selectedSectionVisible.title} / ${selectedFixtureVisible.title}`;
    canvasNote = (
      <>
        {selectedSectionVisible.component} · {selectedSectionVisible.files.join(", ")}
        {selectedFixtureVisible.note ? ` · ${selectedFixtureVisible.note}` : ""}
        {" · "}
        <code>{`#${selectedSectionVisible.id}/${selectedFixtureVisible.id}`}</code>
      </>
    );
    canvas = <FixtureView section={selectedSectionVisible} fixture={selectedFixtureVisible} />;
  } else if (selectedSectionVisible) {
    canvasTitle = selectedSectionVisible.title;
    canvasNote = (
      <>
        {selectedSectionVisible.component} · {selectedSectionVisible.files.join(", ")} · {selectedSectionVisible.fixtures.length} states · <code>{`#${selectedSectionVisible.id}`}</code>
      </>
    );
    canvas = <FixtureGroup section={selectedSectionVisible} fixtures={selectedSectionVisible.fixtures} />;
  } else if (normalizedQuery && visibleSections.length > 0) {
    const count = visibleSections.reduce((sum, section) => sum + section.fixtures.length, 0);
    canvasTitle = "Matching states";
    canvasNote = `${count} match${count === 1 ? "" : "es"} for “${query.trim()}”`;
    canvas = (
      <div className="fixture-stack">
        {visibleSections.map((section) => (
          <FixtureGroup key={section.id} section={section} fixtures={section.fixtures} />
        ))}
      </div>
    );
  } else if (normalizedQuery) {
    canvasTitle = "No matches";
    canvasNote = `Nothing matches “${query.trim()}”. Try a component name or state.`;
    canvas = <p className="fixtures-empty">Filter the sidebar, or open a component from the index.</p>;
  } else if (route.sectionId) {
    canvasTitle = "Unknown fixture";
    canvasNote = (
      <>
        No catalog entry for <code>{`#${route.sectionId}${route.fixtureId ? `/${route.fixtureId}` : ""}`}</code>.
      </>
    );
    canvas = (
      <p className="fixtures-empty">
        Open <code>window.__FIXTURES__</code> in the console for the path list.
      </p>
    );
  } else {
    canvas = (
      <div className="fixtures-index">
        {catalog.map((section) => (
          <button className="fixtures-index-card" key={section.id} type="button" onClick={() => go(section.id)}>
            <strong>{section.title}</strong>
            <span>
              {section.component} · {section.files.join(", ")} · {section.fixtures.length} states · #{section.id}
            </span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className={`fixtures-shell${route.shot ? " is-shot" : ""}`}>
      <nav className="fixtures-nav" aria-label="Fixture catalog">
        <div className="fixtures-nav-header">
          <h1>UI fixtures</h1>
          <p>One component at a time. Press / to filter.</p>
          <input
            ref={filterRef}
            className="fixtures-filter"
            type="search"
            value={query}
            placeholder="Filter components…"
            aria-label="Filter components and states"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="fixtures-nav-list">
          {visibleSections.length === 0 ? (
            <p className="fixtures-nav-empty">No matching components.</p>
          ) : (
            visibleSections.map((section) => {
              const sectionActive = route.sectionId === section.id && !route.fixtureId;
              return (
                <div className="fixtures-nav-section" key={section.id}>
                  <button
                    className={`fixtures-nav-component${sectionActive ? " is-active" : ""}`}
                    type="button"
                    aria-current={sectionActive ? "page" : undefined}
                    onClick={() => go(section.id)}
                  >
                    <span>{section.title}</span>
                    <small>{section.fixtures.length}</small>
                  </button>
                  {section.fixtures.map((fixture) => {
                    const active = route.sectionId === section.id && route.fixtureId === fixture.id;
                    return (
                      <button
                        className={`fixtures-nav-fixture${active ? " is-active" : ""}`}
                        key={fixture.id}
                        type="button"
                        aria-current={active ? "page" : undefined}
                        onClick={() => go(section.id, fixture.id)}
                      >
                        {fixture.title}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
      </nav>
      <main className={`fixtures-canvas${isolated ? " is-isolated" : ""}`}>
        <header className="fixtures-canvas-header">
          <h2>{canvasTitle}</h2>
          <p>{canvasNote}</p>
        </header>
        {canvas}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<FixturesApp />);
