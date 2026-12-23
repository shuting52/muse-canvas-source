// v0.14.9 — 131 技能库的封面与使用说明标签。
//
// 真实预览图策略：先读 shuting-skills-index.json 的 preview 字段（仅当
// shuting52/shuting-muse-skills 仓库里确实存在该技能的预览图片时才填，
// 指向 raw.githubusercontent.com）。若没有真实预览图或图片加载失败，
// 渲染统一的磨砂「分类封面」：每种分类独立渐变 + 白色线条 SVG 图标 +
// 分类短标签，并标注「分类封面」——只是风格化分类封面，不冒充截图。
//
// 使用说明标签完全由技能真实元数据（category / name / description / dir）
// 按固定规则推导，结果稳定可复现、不依赖网络。
import { useState, type ReactNode } from "react";

export type SkillIndexLike = {
  dir: string;
  name: string;
  category: string;
  desc: string;
  sub_skills?: number;
  preview?: string;
};

export type SkillVisualKind =
  | "video-replica"
  | "dance"
  | "face-lock"
  | "character"
  | "drama"
  | "image"
  | "script"
  | "audio"
  | "tool";

type VisualMeta = {
  label: string;
  gradient: string;
  icon: ReactNode;
};

const svgProps = {
  width: 26,
  height: 26,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

const VISUALS: Record<SkillVisualKind, VisualMeta> = {
  "video-replica": {
    label: "视频复刻",
    gradient: "linear-gradient(135deg, #FF9A8B 0%, #FF6A88 55%, #FF99AC 100%)",
    icon: (
      <svg {...svgProps}>
        <rect x="2.5" y="5" width="19" height="14" rx="3" />
        <path d="M7 5v14M17 5v14M2.5 9.5h4.5M17 9.5h4.5M2.5 14.5h4.5M17 14.5h4.5" />
        <path d="m10.5 9.2 4.2 2.8-4.2 2.8z" />
      </svg>
    ),
  },
  dance: {
    label: "舞蹈",
    gradient: "linear-gradient(135deg, #C471F5 0%, #FA71CD 100%)",
    icon: (
      <svg {...svgProps}>
        <path d="M9 18V6l10-2v12" />
        <circle cx="6.5" cy="18" r="2.5" />
        <circle cx="16.5" cy="16" r="2.5" />
        <path d="M4 8.5c1.2-1.6 2.5-2.4 4-2.7M3 12c1.6-.5 3-.4 4.5.3" opacity="0.75" />
      </svg>
    ),
  },
  "face-lock": {
    label: "锁脸",
    gradient: "linear-gradient(135deg, #4FACFE 0%, #00C6FB 60%, #00F2FE 100%)",
    icon: (
      <svg {...svgProps}>
        <path d="M4 8V6.2A2.2 2.2 0 0 1 6.2 4H8M16 4h1.8A2.2 2.2 0 0 1 20 6.2V8M20 16v1.8a2.2 2.2 0 0 1-2.2 2.2H16M8 20H6.2A2.2 2.2 0 0 1 4 17.8V16" />
        <circle cx="12" cy="10" r="2.6" />
        <path d="M8.2 16c.8-1.9 2.1-2.8 3.8-2.8s3 .9 3.8 2.8" />
      </svg>
    ),
  },
  character: {
    label: "角色",
    gradient: "linear-gradient(135deg, #8E7CFF 0%, #B69CFF 60%, #D8C4FF 100%)",
    icon: (
      <svg {...svgProps}>
        <circle cx="12" cy="8" r="3.4" />
        <path d="M5.5 19.5c1-3.2 3.4-5 6.5-5s5.5 1.8 6.5 5" />
        <path d="m19 4 .5 1.4L21 6l-1.5.6L19 8l-.5-1.4L17 6l1.5-.6z" />
      </svg>
    ),
  },
  drama: {
    label: "短剧",
    gradient: "linear-gradient(135deg, #FFB347 0%, #FF7E5F 100%)",
    icon: (
      <svg {...svgProps}>
        <path d="M4 10h16v8.5A1.5 1.5 0 0 1 18.5 20h-13A1.5 1.5 0 0 1 4 18.5z" />
        <path d="M4.6 10 6 5.5l13.4 1.8L20 10" />
        <path d="m9 6.2.7 3.4M13 6.8l.7 3.2M16.6 7.2l.7 2.8" />
      </svg>
    ),
  },
  image: {
    label: "生图",
    gradient: "linear-gradient(135deg, #43E97B 0%, #38F9D7 55%, #5AC8FA 100%)",
    icon: (
      <svg {...svgProps}>
        <rect x="3" y="4.5" width="18" height="15" rx="3" />
        <circle cx="8.5" cy="9.5" r="1.5" />
        <path d="m4.5 17 4.8-4.6 3.2 3 2.8-2.6 4.2 4.2" />
      </svg>
    ),
  },
  script: {
    label: "脚本",
    gradient: "linear-gradient(135deg, #667EEA 0%, #764BA2 100%)",
    icon: (
      <svg {...svgProps}>
        <path d="M6.5 3.5h7.2L18.5 8.3V19a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5z" />
        <path d="M13.5 3.8V8.5h4.7M8 12h7M8 15.5h5.5" />
      </svg>
    ),
  },
  audio: {
    label: "音频",
    gradient: "linear-gradient(135deg, #20C6B7 0%, #4E8DF5 100%)",
    icon: (
      <svg {...svgProps}>
        <path d="M4 10.5v3M7.5 8v8M11 5.5v13M14.5 8.5v7M18 10.5v3M20.5 12h-.1" />
      </svg>
    ),
  },
  tool: {
    label: "工具",
    gradient: "linear-gradient(135deg, #7F8C9B 0%, #4B79A1 100%)",
    icon: (
      <svg {...svgProps}>
        <path d="M14.5 6.2a4 4 0 0 0-5.3 4.9L4 16.3V20h3.7l5.2-5.2a4 4 0 0 0 4.9-5.3l-2.4 2.4-2.6-.6-.6-2.6z" />
        <circle cx="6.5" cy="17.5" r=".8" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
};

function combinedText(skill: SkillIndexLike): string {
  return `${skill.dir} ${skill.name} ${skill.category} ${skill.desc}`.toLowerCase();
}

export function skillVisualKind(skill: SkillIndexLike): SkillVisualKind {
  const text = combinedText(skill);
  if (/face.?swap|face.?lock|face.?lock|锁脸|锁人|换脸|捏脸|身份基准|人脸锁定/.test(text)) {
    return "face-lock";
  }
  if (/dance|舞蹈|手势舞|舞步|kpop|街舞|变装视频/.test(text)) return "dance";
  if (/lapian|拉片|复刻|remake|replica|1:1|逐镜头|reference video|viral|拆解.*视频|同款视频/.test(text)) {
    return "video-replica";
  }
  if (/character|角色|三视图|turnaround|人设|brand.?ip|吉祥物|ip 形象|ip形象|形象资产/.test(text)) {
    return "character";
  }
  if (/短剧|drama|剧本|分镜|storyboard|nana|对白|comedy.?dialogue|剧情|sci-fi director/.test(text)) {
    return "drama";
  }
  if (/audio|配音|音乐|music|voice|歌声|rvc|singing|\bmv\b|音效|tts|播客|podcast|口播音频/.test(text)) {
    return "audio";
  }
  const hasImageWord =
    /生图|image|poster|海报|插画|封面|电商|product|infographic|小红书|漫画|comic|\bppt\b|design|视觉|logo|排版|字体|摄影|portrait|art|插画|手帐|漫画|视觉/.test(
      text,
    );
  if (hasImageWord) return "image";
  if (/脚本|script|prompt|提示词|文案|口播|写作|文章|article|story|提纲|caption|seo|营销|翻译|选题/.test(text)) {
    return "script";
  }
  if (/android|compose|release|crash|desktop|system|routing|search|grok|proxy|node|cli|api|代码|\bcode\b|软件|工具|tool|setup|local|memory|学习|loop|部署|debug|诊断|目录|catalog/.test(text)) {
    return "tool";
  }
  return "tool";
}

export function skillCoverMeta(kind: SkillVisualKind): VisualMeta {
  return VISUALS[kind];
}

export type SkillUsageGuide = {
  kind: SkillVisualKind;
  coverLabel: string;
  scene: string;
  input: string;
  output: string;
  cta: string;
};

export const SKILL_USAGE_CTA = "点开可看完整用法 + 一键套用到画布";

/** Deterministic usage-guide tags derived from real skill metadata. */
export function skillUsageGuide(skill: SkillIndexLike): SkillUsageGuide {
  const kind = skillVisualKind(skill);
  const text = combinedText(skill);
  let scene = "";
  let input = "";
  let output = "";

  if (kind === "video-replica") {
    const isLapian = /lapian|拉片|拆解|1:1|remake|复刻|viral|逐镜头/.test(text);
    scene = isLapian ? "爆款拉片" : "视频复刻";
    input = "传参考视频";
    output = isLapian ? "提示词+分镜" : "成片脚本";
  } else if (kind === "dance") {
    scene = "舞蹈复刻";
    input = "传参考视频";
    output = "动作分镜提示词";
  } else if (kind === "face-lock") {
    scene = "角色锁脸";
    input = "传人像图";
    output = "一致性提示词";
  } else if (kind === "character") {
    scene = "角色设定";
    input = "传人像图";
    output = "角色三视图";
  } else if (kind === "drama") {
    scene = "短剧分镜";
    input = "传剧本";
    output = "提示词+分镜";
  } else if (kind === "image") {
    if (/电商|product|带货|小黄车|商品|卖点/.test(text)) {
      scene = "电商带货";
      input = "传产品图/卖点";
      output = "带货脚本+画面";
    } else if (/海报|poster|封面|杂志|小红书|卡片|ppt/.test(text)) {
      scene = "封面海报";
      input = "输入文字";
      output = "提示词+版式";
    } else {
      scene = "生图视觉";
      input = "输入文字";
      output = "提示词+画面";
    }
  } else if (kind === "audio") {
    scene = /配音|tts|voice/.test(text) ? "配音音效" : "音乐音频";
    input = /音乐|music|\bmv\b|singing|歌声/.test(text) ? "输入歌名/歌词" : "输入文字/传音频";
    output = "配音脚本+音频";
  } else if (kind === "script") {
    scene = /口播/.test(text) ? "口播文案" : "脚本文案";
    input = "输入文字";
    output = "成片脚本";
  } else {
    scene = "工具流程";
    input = "输入需求";
    output = "操作步骤";
  }

  return {
    kind,
    coverLabel: VISUALS[kind].label,
    scene,
    input,
    output,
    cta: SKILL_USAGE_CTA,
  };
}

/** Preview thumbnail when a real repo image exists; otherwise stylized category cover. */
export function SkillCover({
  skill,
  hero = false,
}: {
  skill: SkillIndexLike;
  hero?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const kind = skillVisualKind(skill);
  const meta = VISUALS[kind];
  const sizeCls = hero ? " is-hero" : "";
  if (skill.preview && !failed) {
    return (
      <span className={`shuting-skill-cover has-image${sizeCls}`} data-cover-kind={kind}>
        <img
          src={skill.preview}
          alt={`${skill.name} 预览图`}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      </span>
    );
  }
  return (
    <span
      className={`shuting-skill-cover skill-cover--${kind}${sizeCls}`}
      data-cover-kind={kind}
      style={{ background: meta.gradient }}
      aria-hidden="true"
    >
      <span className="shuting-skill-cover-orb" />
      <span className="shuting-skill-cover-icon">{meta.icon}</span>
      <span className="shuting-skill-cover-label">{meta.label}</span>
      <span className="shuting-skill-cover-tag">分类封面</span>
    </span>
  );
}

/** Usage-guide pills shown on library cards and inside the detail sheet. */
export function SkillUsageTags({
  skill,
  compact = false,
}: {
  skill: SkillIndexLike;
  compact?: boolean;
}) {
  const g = skillUsageGuide(skill);
  return (
    <span
      className={`shuting-usage-tags${compact ? " is-compact" : ""}`}
      aria-label="使用说明标签"
      data-skill-usage-tags="true"
    >
      <span className="shuting-usage-tag is-scene" title={`适用场景：${g.scene}`}>
        场景 · {g.scene}
      </span>
      <span className="shuting-usage-tag is-input" title={`需要输入：${g.input}`}>
        输入 · {g.input}
      </span>
      <span className="shuting-usage-tag is-output" title={`输出：${g.output}`}>
        输出 · {g.output}
      </span>
      <span className="shuting-usage-tag is-cta" title={g.cta}>
        {compact ? "点开看完整用法 + 一键套用" : g.cta}
      </span>
    </span>
  );
}
