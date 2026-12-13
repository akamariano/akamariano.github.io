// Corre solo en CI (o localmente para pruebas): consulta la API de GitHub,
// filtra forks y exclusiones, y escribe data/projects.json para servirlo estatico.
import { writeFile, mkdir } from "node:fs/promises";
import { readFile } from "node:fs/promises";

const GITHUB_USER = "akamariano";
const CONFIG_PATH = new URL("../projects.config.json", import.meta.url);
const OUTPUT_DIR = new URL("../data/", import.meta.url);
const OUTPUT_PATH = new URL("../data/projects.json", import.meta.url);

async function loadConfig() {
  try {
    const raw = await readFile(CONFIG_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return {
      exclude: new Set(parsed.exclude ?? []),
      pinned: parsed.pinned ?? [],
      descriptions: parsed.descriptions ?? {},
      extraTech: parsed.extraTech ?? {},
      demoUrl: parsed.demoUrl ?? {},
      screenshot: parsed.screenshot ?? {},
      howTo: parsed.howTo ?? {},
      titles: parsed.titles ?? {},
      featured: parsed.featured ?? {},
      category: parsed.category ?? {},
      window: parsed.window ?? {},
      caseStudy: parsed.caseStudy ?? {},
      extra: parsed.extra ?? [],
      standalone: parsed.standalone ?? [],
    };
  } catch {
    return { exclude: new Set(), pinned: [], descriptions: {}, extraTech: {}, demoUrl: {}, screenshot: {}, howTo: {}, titles: {}, featured: {}, category: {}, window: {}, caseStudy: {}, extra: [], standalone: [] };
  }
}

function authHeaders() {
  const headers = { Accept: "application/vnd.github+json" };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  return headers;
}

async function fetchTech(repoName) {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${GITHUB_USER}/${repoName}/languages`,
      { headers: authHeaders() }
    );
    if (!res.ok) return [];
    const langs = await res.json();
    const total = Object.values(langs).reduce((sum, v) => sum + v, 0) || 1;
    return Object.entries(langs)
      .sort((a, b) => b[1] - a[1])
      .filter(([, bytes]) => bytes / total >= 0.03)
      .slice(0, 5)
      .map(([name]) => name);
  } catch {
    return [];
  }
}

async function fetchRepos() {
  const res = await fetch(
    `https://api.github.com/users/${GITHUB_USER}/repos?per_page=100&sort=updated`,
    { headers: authHeaders() }
  );

  if (!res.ok) {
    throw new Error(`GitHub API respondio ${res.status}: ${await res.text()}`);
  }

  return res.json();
}

// id: nombre del repo, o el id de una entrada de "extra" (un proyecto dentro de una carpeta del repo).
// descriptions y howTo pueden ser texto o { es, en }; el frontend elige según el idioma.
async function toCard(repo, id, path, config) {
  const { titles, descriptions, extraTech, demoUrl, screenshot, howTo, featured, category, window, caseStudy } = config;
  const extra = extraTech[id] ?? [];
  // Un subproyecto (o un proyecto sin repo público) no usa lenguajes del repo: su stack va completo en extraTech
  const langs = path || repo.standalone ? [] : await fetchTech(repo.name);
  return {
    name: id,
    title: titles[id] ?? null,
    description: descriptions[id] || repo.description,
    url: path ? `${repo.html_url}/tree/${repo.default_branch}/${path}` : repo.html_url,
    homepage: repo.homepage || null,
    demoUrl: demoUrl[id] ?? null,
    screenshot: screenshot[id] ?? null,
    howTo: howTo[id] ?? null,
    featured: featured[id] ?? null,
    category: category[id] ?? "software",
    // Marco de la captura: { kind: "browser" | "terminal" | "app", title }; sin él, navegador con la URL
    window: window[id] ?? null,
    caseStudy: caseStudy[id] ?? null,
    language: repo.language,
    tech: [...new Set([...extra, ...langs])],
    stars: path ? 0 : repo.stargazers_count,
    topics: repo.topics ?? [],
    updatedAt: repo.pushed_at || repo.updated_at,
  };
}

async function main() {
  const [config, repos] = await Promise.all([loadConfig(), fetchRepos()]);

  const byName = new Map(repos.map((repo) => [repo.name, repo]));
  const entries = repos
    .filter((repo) => !repo.fork && !config.exclude.has(repo.name))
    .map((repo) => ({ repo, id: repo.name, path: null }));
  // Proyectos dentro de una carpeta de un repo (p. ej. los 3 del laboratorio de SO1).
  // Solo aparecen si el repo es público, igual que los demás.
  config.extra.forEach(({ id, repo, path }) => {
    if (byName.has(repo)) entries.push({ repo: byName.get(repo), id, path });
  });
  // Proyectos sin repo público (trabajo para clientes con código privado): la tarjeta enlaza al sitio en vivo
  config.standalone.forEach(({ id, url, updatedAt }) => {
    const repo = {
      standalone: true,
      name: id,
      html_url: url,
      homepage: url,
      description: null,
      language: null,
      stargazers_count: 0,
      topics: [],
      pushed_at: updatedAt,
      updated_at: updatedAt,
    };
    entries.push({ repo, id, path: null });
  });

  entries.sort((a, b) => {
    const aPinned = config.pinned.indexOf(a.id);
    const bPinned = config.pinned.indexOf(b.id);
    if (aPinned !== -1 || bPinned !== -1) {
      if (aPinned === -1) return 1;
      if (bPinned === -1) return -1;
      return aPinned - bPinned;
    }
    return new Date(b.repo.updated_at) - new Date(a.repo.updated_at);
  });

  const payload = {
    generatedAt: new Date().toISOString(),
    projects: await Promise.all(entries.map(({ repo, id, path }) => toCard(repo, id, path, config))),
  };

  await mkdir(OUTPUT_DIR, { recursive: true });
  await writeFile(OUTPUT_PATH, JSON.stringify(payload, null, 2));

  console.log(`Escritos ${payload.projects.length} proyectos en data/projects.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
