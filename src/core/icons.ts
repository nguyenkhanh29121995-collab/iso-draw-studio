/**
 * Icon registry: 24×24 stroke paths (round caps, 1.8 stroke).
 * Shared by the React UI (inline <svg>) and the renderer (Path2D → CanvasTexture decal).
 */
export const ICONS: Record<string, string> = {
  server: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01M12 7h5M12 17h5',
  database: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  cloud: 'M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 8.5a4.5 4.5 0 0 1-.5 9.5z',
  container: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12L4 7.5M12 12v9',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z',
  network: 'M12 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM5 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM19 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 8v4M12 12l-6 4M12 12l6 4',
  app: 'M4 5h16v14H4zM4 9h16M7 7h.01M10 7h.01',
  api: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1',
  code: 'M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14',
  queue: 'M4 6h3v12H4zM9 6h3v12H9zM14 6h3v12h-3zM19 6h1v12h-1z',
  monitor: 'M3 4h18v12H3zM8 20h8M12 16v4',
  mobile: 'M8 2h8a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM11 18h2',
  cart: 'M3 4h2l2.4 11h10.2L20 8H6.2M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM17 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  card: 'M3 6h18v12H3zM3 10h18M7 15h4',
  box: 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8',
  storage: 'M4 7h16v4H4zM4 13h16v4H4zM7 9h.01M7 15h.01',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  logs: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
  cicd: 'M7 8c-3 0-4 2-4 4s1 4 4 4c3.5 0 6.5-8 10-8 3 0 4 2 4 4s-1 4-4 4c-3.5 0-6.5-8-10-8z',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c0-4 3.6-6 8-6s8 2 8 6',
  users: 'M9 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5M16 5.5a3 3 0 0 1 0 6M18 14.8c2.4.6 4 2.3 4 5.2',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  router: 'M3 14h18v6H3zM7 17h.01M11 17h.01M8 10a6 6 0 0 1 8 0M5.5 7.5a10 10 0 0 1 13 0',
  switch: 'M3 8h18v8H3zM6 12h.01M9 12h.01M12 12h.01M15 12h.01M18 12h.01',
  wifi: 'M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01M2 9a15 15 0 0 1 20 0',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  bell: 'M6 9a6 6 0 0 1 12 0c0 6 2 8 2 8H4s2-2 2-8M10 20a2 2 0 0 0 4 0',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5',
  cpu: 'M7 7h10v10H7zM10 10h4v4h-4zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3',
  key: 'M8 14a4 4 0 1 1 0-8 4 4 0 0 1 0 8zM11 9h10M17 9v4M20 9v3',
  branch: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9c0 6-12 3-12 9',
  play: 'M7 4l13 8-13 8z',
  doc: 'M6 3h9l4 4v14H6zM14 3v5h5',
  table: 'M3 5h18v14H3zM3 10h18M3 15h18M9 5v14',
  lane: 'M3 4h18v16H3zM3 9h18M3 14h18M7 4v16',
  frame: 'M3 7h18M7 3v18M3 17h18M17 3v18',
  image: 'M3 5h18v14H3zM8 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM21 17l-6-6-9 8',
  text: 'M5 6V4h14v2M12 4v16M9 20h6',
  gateway: 'M12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v4M12 13v8M5 18l4-5M19 18l-4-5',
  lambda: 'M6 4h4l8 16M13 11l-6 9',
  signpost: 'M12 3v18M5 6h11l3 3-3 3H5zM19 14H8l-3 3 3 3h11',
  helm: 'M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.9 2.9M15.5 15.5l2.9 2.9M5.6 18.4l2.9-2.9M15.5 8.5l2.9-2.9M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  archive: 'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
  folder: 'M3 6h6l2 2h10v11H3z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  sparkle: 'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 3v4M17 5h4',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1',
  gauge: 'M4 16a8 8 0 1 1 16 0M12 16l4-5M8 19h8',
  flag: 'M5 21V4M5 4h12l-2 4 2 4H5',
  warehouse: 'M3 10l9-6 9 6v10H3zM7 20v-6h10v6M7 17h10',
  waves: 'M3 8c3-3 6 3 9 0s6 3 9 0M3 14c3-3 6 3 9 0s6 3 9 0M3 20c3-3 6 3 9 0s6 3 9 0',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1',
  xmark: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  circle: 'M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z',
  component: 'M8 4h12v16H8zM4 8h7v3H4zM4 13h7v3H4z',
  laptop: 'M5 5h14v10H5zM2 19h20l-2-4H4z',
  printer: 'M7 3h10v5H7zM4 8h16v9h-3M7 17H4M7 14h10v7H7z',
  phone: 'M7 3h10v18H7zM10 18h4',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3zM12 10a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  tablet: 'M5 3h14v18H5zM11 18h2',
  checkbox: 'M4 4h16v16H4zM8 12l3 3 5-6',
  chevronDown: 'M6 9l6 6 6-6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  rocket: 'M12 2c4 3 5 8 3 13H9C7 10 8 5 12 2zM9 15l-3 3 1 3 3-2M15 15l3 3-1 3-3-2M12 8a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  pulse: 'M3 12h4l3-7 4 14 3-7h4',
  robot: 'M6 8h12v11H6zM12 4v4M9 13h.01M15 13h.01M9 16h6M3 12v3M21 12v3',
  bug: 'M8 9a4 4 0 0 1 8 0v6a4 4 0 0 1-8 0zM12 9v10M4 12h4M16 12h4M5 7l3 2M19 7l-3 2M5 18l3-2M19 18l-3-2',
  coin: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1.2 0-2.2-.6-2.6-1.6M12 6.5v11',
  bank: 'M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18',
  wallet: 'M3 7h16v12H3zM3 7l12-3v3M15 12h6v3h-6z',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',
  pen: 'M4 20l4-1 11-11-3-3L5 16zM14 6l3 3',
  door: 'M6 3h10v18H6zM16 21h3M13 12h.01',
  leaf: 'M5 19c0-8 6-14 15-15-1 9-7 15-15 15zM5 19l7-7',
  bed: 'M3 18V8M3 14h18v4M21 18v-4M7 11h5v3',
  chair: 'M7 4h10v8H7zM6 12h12v3H6zM8 15v5M16 15v5',
  stairs: 'M3 20h5v-4h4v-4h4V8h5',
  target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  ticket: 'M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4zM14 7v10',
  certificate: 'M4 4h16v11H4zM8 8h8M8 11h5M15 15l-1 6 3-2 3 2-1-6M17 12a3 3 0 1 0 0 6',
  prompt: 'M4 5h16v14H4zM7 10l3 2-3 2M12 15h5',
  plug: 'M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5',
  brain: 'M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 3 3h1V4zM15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-3 3h-1V4z',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H4a4 4 0 0 0 4 4M16 6h4a4 4 0 0 1-4 4M12 13v4M8 21h8M10 17h4v4h-4z',
  replay: 'M12 5V2L7 6l5 4V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z',
  truck: 'M2 7h11v9H2zM13 10h5l3 3v3h-8M5.5 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM17.5 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  package: 'M12 3l8 4v10l-8 4-8-4V7zM4 7l8 4 8-4M12 11v10M8 5l8 4',
  barcode: 'M4 5v14M7 5v14M10 5v10M12 5v14M15 5v10M17 5v14M20 5v14',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h3v3h-3zM19 15v5M15 19h3',
  store: 'M4 9l1-5h14l1 5M4 9a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0M5 9v11h14V9M9 20v-6h6v6',
  star: 'M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 5.9-5.3-3-5.3 3 1.2-5.9L3.4 9.3l6-.7z',
  pin: 'M12 21s-7-7.2-7-11.5a7 7 0 1 1 14 0C19 13.8 12 21 12 21zM12 7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  compass: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.5 8.5l-2 5-5 2 2-5z',
  hourglass: 'M6 3h12M6 21h12M7 3c0 7 10 7 10 0M7 21c0-7 10-7 10 0',
  gift: 'M4 9h16v4H4zM6 13h12v8H6zM12 9v12M12 9C9 9 7 7.6 7 6a2 2 0 0 1 4-.9L12 8l1-2.9A2 2 0 0 1 17 6c0 1.6-2 3-5 3z',
  puzzle: 'M9 4h6v3a2 2 0 1 1 0 4h3v9h-4a2.5 2.5 0 1 0-4 0H4v-5a2 2 0 1 1 0-4V7h5z',
  crown: 'M4 18h16M4 18L3 7l5 4 4-7 4 7 5-4-1 11',
  gem: 'M7 4h10l4 5-9 12L3 9zM3 9h18M9.5 9L12 21M14.5 9L12 21M7 4l2.5 5M17 4l-2.5 5',
  medal: 'M12 9a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM9 10L5 3M15 10l4-7M10.5 3H5M19 3h-5.5',
  warning: 'M12 4l9.5 16.5h-19zM12 10v5M12 18h.01',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8h.01M12 11v6',
  question: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9a2.6 2.6 0 0 1 5 1c0 1.8-2.5 2-2.5 4M12 17h.01',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M4.5 4.5l2 2M17.5 17.5l2 2M4.5 19.5l2-2M17.5 6.5l2-2',
  rain: 'M7 13a5 5 0 1 1 1.2-9.9A6 6 0 0 1 19 7.5 3.8 3.8 0 0 1 18 15H7zM8 17l-1.5 3M13 17l-1.5 3M18 17l-1.5 3',
  snow: 'M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9M12 6l2-2M12 6l-2-2M12 18l2 2M12 18l-2 2',
  tree: 'M12 3l5 6h-3l4 5h-4l4 5H6l4-5H6l4-5H7zM12 19v3',
  flower: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 9c-3-1-3-5 0-6 3 1 3 5 0 6zM12 15c3 1 3 5 0 6-3-1-3-5 0-6zM9 12c-1-3-5-3-6 0 1 3 5 3 6 0zM15 12c1-3 5-3 6 0-1 3-5 3-6 0z',
  mountain: 'M3 19L10 6l4 7 2-3 5 9zM10 6l2 4-2 2-2-2z',
  fire: 'M12 3c4 4 7 7 7 11a7 7 0 0 1-14 0c0-2.5 1.2-4.6 3-6.5 0 2 .8 3.2 2 3.5-.4-2.8.5-5.6 2-8z',
  drop: 'M12 3c4 5 7 8.5 7 12a7 7 0 0 1-14 0c0-3.5 3-7 7-12zM9.5 15a3 3 0 0 0 3 3',
  battery: 'M3 8h15v8H3zM21 10v4M6 11v2M9.5 11v2M13 11v2',
  solar: 'M4 4h16l2 10H2zM8 4l-1 10M16 4l1 10M3.5 9h17M12 14v4M8 21h8M12 18v3',
  wind: 'M12 21v-8M12 13L6 4h12zM9 21h6M3 10h2M19 10h2',
  pylon: 'M9 21L11 3h2l2 18M5 8h14M4 13h16M9 21h6M5 8l14 5M19 8L5 13',
  bulb: 'M9 21h6M10 18h4M12 3a6 6 0 0 1 4 10.5c-.8.7-1 1.5-1 2.5h-6c0-1-.2-1.8-1-2.5A6 6 0 0 1 12 3z',
  book: 'M4 5a3 3 0 0 1 3-3h13v17H7a3 3 0 0 0-3 3zM4 19V5M20 15H7a3 3 0 0 0-3 3M9 6h7',
  gradcap: 'M2 9l10-5 10 5-10 5zM6 11v5c0 1.5 3 3 6 3s6-1.5 6-3v-5M22 9v6',
  flask: 'M10 3h4M11 3v6l-6 10a1.5 1.5 0 0 0 1.3 2h11.4a1.5 1.5 0 0 0 1.3-2l-6-10V3M7.5 15h9',
  atom: 'M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM12 2c2.5 0 4.5 4.5 4.5 10S14.5 22 12 22 7.5 17.5 7.5 12 9.5 2 12 2zM3.3 7c1.3-2.2 6.2-1.6 11 1.2s7.7 6.6 6.4 8.8-6.2 1.6-11-1.2S2 9.2 3.3 7z',
  pencil: 'M4 20l1-4L16 5l3 3L8 19zM13 8l3 3M4 20l4-1',
  rulerIcon: 'M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
  calculator: 'M5 3h14v18H5zM5 8h14M9 12h.01M12 12h.01M15 12h.01M9 15h.01M12 15h.01M15 15h.01M9 18h6',
  car: 'M4 16v-4l2-5h12l2 5v4M4 12h16M6.5 16a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM17.5 16a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM8 7v5M16 7v5',
  bus: 'M4 4h16v13H4zM4 9h16M4 17v2.5M20 17v2.5M8 13h.01M16 13h.01M8 4V2M16 4V2',
  train: 'M6 3h12v13H6zM6 9h12M12 3v6M8 19l-2 3M16 19l2 3M6 16l12 .01M9 13h.01M15 13h.01',
  ship: 'M4 16l1-7h14l1 7M12 9V4h5v5M12 6H7v3M2 19c2 2 4 2 6 0s4-2 6 0 4 2 6 0',
  plane: 'M10 21l2-7 8-6c1-.8.5-2.5-1-2L4 11l3 2 4-1-2 6z',
  bike: 'M6 15a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM18 15a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM6 19l4-9h6M10 10l4 9M14 6h3l1 4',
  trafficlight: 'M8 3h8v14H8zM12 6a1.3 1.3 0 1 0 0 2.6A1.3 1.3 0 0 0 12 6zM12 11a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zM12 17v4M9 21h6',
  fuel: 'M5 3h9v18H5zM5 8h9M14 11h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V9l-3-3M3 21h13',
  house: 'M4 11l8-7 8 7M6 10v10h12V10M10 20v-6h4v6',
  buildingIcon: 'M5 21V5h9v16M14 9h5v12M3 21h18M8 8h.01M11 8h.01M8 11h.01M11 11h.01M8 14h.01M11 14h.01M17 12h.01M17 15h.01',
  factory: 'M3 21V9l6 4V9l6 4V9l6 4v8zM7 17h2M12 17h2M17 17h2M5 9V4h3v5',
  hospital: 'M4 21V7h16v14M9 21v-5h6v5M12 10v4M10 12h4M3 21h18M9 7V3h6v4',
  school: 'M12 3l9 5v2H3V8zM5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 18h18v3H3z',
  hotel: 'M4 21V4h16v17M3 21h18M8 8h2M14 8h2M8 12h2M14 12h2M10 21v-4h4v4',
  bridgeIcon: 'M2 17h20M4 17V9M20 17V9M2 9c6 5 14 5 20 0M8 17v-4.3M12 17v-5M16 17v-4.3',
  antenna: 'M12 8a2 2 0 1 0 0 4M12 8a2 2 0 1 1 0 4M12 12v9M8 21h8M7 6a7 7 0 0 1 10 0M4.5 3.5a10.5 10.5 0 0 1 15 0',
  funnel: 'M3 4h18l-7 8v7l-4 2v-9z',
  pie: 'M12 3a9 9 0 1 0 9 9h-9zM14 2a9 9 0 0 1 8 8h-8z',
  trendup: 'M3 17l6-6 4 4 7-8M15 7h5v5',
  trenddown: 'M3 7l6 6 4-4 7 8M15 17h5v-5',
  umbrella: 'M12 2a10 10 0 0 1 10 10H2A10 10 0 0 1 12 2zM12 12v6a2 2 0 0 1-4 0M12 2v2',
  stack: 'M4 7l8-4 8 4-8 4zM4 12l8 4 8-4M4 17l8 4 8-4'
};

/* v1.33 — the 500 solid "fa-" glyphs (~400 KB of path data, a fifth of the app's code) are their own
 * download; they join ICONS when they arrive, and whatever shows icons listens (onIconsChange) and draws
 * again. Exports wait for them (iconsReady). The built-in outline icons above are there from the start.
 * v1.39: the download starts the first time a solid glyph is asked for (iconPath, the icon picker, an
 * export) instead of at every start: most diagrams never use one. */
const solidPaths = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
let loading: Promise<void> | undefined, idle = false;
/** Resolves once the solid glyphs are in ICONS (at once if they already are). */
export function iconsReady(): Promise<void> {
  return loading ??= import('./expandedIcons').then(({ EXPANDED_ICONS }) => {
    for (const [k, d] of Object.entries(EXPANDED_ICONS)) { ICONS[k] = d; solidPaths.add(d); }
    version++;
    for (const cb of listeners) cb();
  });
}
/** Called once the solid glyphs have arrived; returns an unsubscribe function. */
export const onIconsChange = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
/** Goes up by one when icons arrive: for useSyncExternalStore and memo keys. */
export const iconsVersion = () => version;
/** The solid glyphs are all named "fa-…" (filled, not stroked). */
export const isSolidIcon = (name: string | undefined): boolean => !!name && name.startsWith('fa-');
export const isSolidIconPath = (d: string): boolean => solidPaths.has(d);
/** The path of an icon; asking for a solid glyph that has not arrived starts its download (it is drawn
 *  when it arrives, through onIconsChange). */
export function iconPath(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const d = ICONS[name];
  if (d === undefined && isSolidIcon(name) && typeof window !== 'undefined' && !loading && !idle) {
    // not in the way of the first frames (library thumbnails ask at once): a moment after the page is up,
    // when the browser is idle. Code that needs the glyphs now (export, the icon picker) calls iconsReady.
    const go = () => { void iconsReady().catch(() => { loading = undefined; }).finally(() => { idle = false; }); };
    const later = () => setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(go, { timeout: 1500 }) : go()), 1200);
    idle = true;
    if (document.readyState === 'complete') later(); else addEventListener('load', later, { once: true });
  }
  return d;
}

export function iconSvg(name: string | undefined, size = 18, color = 'currentColor'): string {
  const d = iconPath(name);
  if (!d) return '';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${isSolidIcon(name) ? color : 'none'}" stroke="${isSolidIcon(name) ? 'none' : color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
}
