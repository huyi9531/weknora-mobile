#!/usr/bin/env node
/**
 * 从 assets/brand/*.svg 渲染品牌 PNG（图标 / 自适应前景 / 启动图 / 应用内 logo）。
 *
 * 不引入 npm 依赖：用系统已安装的 Chrome（或 Edge）做无头截图，1:1 输出 1024×1024 透明 PNG。
 * Chrome 路径可用环境变量 CHROME_BIN 覆盖。
 *
 * 用法：npm run brand:assets （cwd = apps/mobile）
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const brandDir = path.join(appRoot, 'assets/brand');
const uiKitImages = path.resolve(appRoot, '../../libs/mobile/shared/ui/ui-kit/src/assets/images');
const SIZE = 1024;

/** 源文件里图形（墨迹）占 1024 画布的比例；派生目标按此换算缩放 */
const SOURCES = {
  icon: { file: 'icon.svg', ink: 736 / 1024 },
  foreground: { file: 'icon-foreground.svg', ink: 480 / 1024 },
  dark: { file: 'icon-dark.svg', ink: 736 / 1024 },
};

const TARGETS = [
  {
    out: path.join(appRoot, 'assets/icon.png'),
    source: 'icon',
    ink: 736 / 1024,
    note: '启动器图标（白底不透明）',
  },
  {
    out: path.join(appRoot, 'assets/adaptive-icon.png'),
    source: 'foreground',
    ink: 480 / 1024,
    note: 'Android 自适应前景（47% → 可见区约 70%）',
  },
  {
    out: path.join(appRoot, 'assets/splash.png'),
    source: 'foreground',
    ink: 0.75,
    note: '启动图（imageWidth 180 → 可见约 135dp）',
  },
  {
    out: path.join(appRoot, 'assets/splash-dark.png'),
    source: 'dark',
    ink: 0.75,
    note: '深色启动图（亮蓝墨迹，配 #222526 深底）',
  },
  {
    out: path.join(uiKitImages, 'ai-logo.png'),
    source: 'foreground',
    ink: 0.84,
    note: '应用内 logo（100px 容器 → 约 84px）',
  },
  {
    out: path.join(uiKitImages, 'ai-logo-dark.png'),
    source: 'dark',
    ink: 0.84,
    note: '应用内 logo 深色版',
  },
];

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  path.join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const findBrowser = () => {
  const hit = CHROME_CANDIDATES.find((p) => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  });
  if (!hit) {
    throw new Error('找不到 Chrome/Edge，请设置 CHROME_BIN 指向可执行文件');
  }
  return hit;
};

/** 取出根 -svg 之外的内部内容，便于套一层缩放 */
const loadSource = (key) => {
  const raw = fs.readFileSync(path.join(brandDir, SOURCES[key].file), 'utf8');
  const match = raw.match(/^\s*(?:<\?xml[^>]*\?>\s*)?<svg[^>]*>([\s\S]*)<\/svg>\s*$/);
  if (!match) {
    throw new Error(`${SOURCES[key].file} 结构不符合预期（需要单个根 <svg>）`);
  }
  return match[1];
};

const composeSvg = (inner, scale) =>
  [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">`,
    `  <g transform="translate(512 512) scale(${scale}) translate(-512 -512)">`,
    inner,
    '  </g>',
    '</svg>',
  ].join('\n');

const pngSize = (buf) => ({
  width: buf.readUInt32BE(16),
  height: buf.readUInt32BE(20),
});

const main = () => {
  const browser = findBrowser();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guohe-brand-'));
  const profileDir = path.join(tmpDir, 'profile');
  const sources = Object.fromEntries(Object.keys(SOURCES).map((k) => [k, loadSource(k)]));

  const rows = [];

  TARGETS.forEach((target, i) => {
    const scale = target.ink / SOURCES[target.source].ink;
    const svgPath = path.join(tmpDir, `render-${i}.svg`);
    const shotPath = path.join(tmpDir, `render-${i}.png`);
    fs.writeFileSync(svgPath, composeSvg(sources[target.source], scale), 'utf8');

    execFileSync(
      browser,
      [
        '--headless',
        '--disable-gpu',
        '--hide-scrollbars',
        '--no-first-run',
        '--no-default-browser-check',
        '--force-device-scale-factor=1',
        `--user-data-dir=${profileDir}`,
        `--window-size=${SIZE},${SIZE}`,
        '--default-background-color=00000000',
        `--screenshot=${shotPath}`,
        pathToFileURL(svgPath).href,
      ],
      { stdio: 'ignore' },
    );

    const png = fs.readFileSync(shotPath);
    const { width, height } = pngSize(png);
    if (width !== SIZE || height !== SIZE) {
      throw new Error(`${target.out} 渲染尺寸错误：${width}×${height}`);
    }
    if (png.length < 1024) {
      throw new Error(`${target.out} 渲染结果过小（${png.length} 字节），疑似空白页`);
    }
    fs.writeFileSync(target.out, png);
    rows.push({
      目标: path.relative(path.resolve(appRoot, '../..'), target.out).replace(/\\/g, '/'),
      来源: SOURCES[target.source].file,
      墨迹: `${Math.round(target.ink * 100)}%`,
      缩放大: `${scale.toFixed(3)}×`,
      说明: target.note,
    });
  });

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.table(rows);
  console.log(`\n已用 ${path.basename(browser)} 渲染 ${rows.length} 个 PNG（${SIZE}×${SIZE}）`);
};

main();
