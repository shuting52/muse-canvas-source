// v0.11.4 创作精选 — ONLY video & image prompt cards (纯提示词).
//
// User feedback (#2479): 「创作精选不要把技能跟视频放一块，创作精选只能出现视频和图片提示词。」
// Skill / workflow templates (FEATURED_SKILLS in homePage.tsx) now live in their
// own「技能模板」section of the 技能 tab; 创作精选 shows prompt cards only:
//   - kind "video": @Allin1828's Muse Video2 / Muse Video prompts (xPrompts.ts)
//   - kind "image": curated still-image prompts (cover = existing plaza art)
// Every card opens the prompt preview modal and can be loaded into the composer
// with one tap (装入输入框) or copied to the clipboard.
import { X_FEATURED_PROMPTS } from "./xPrompts";
import { NOAH_PROMPTS, NOAH_PROMPTS_PAGE_URL, NOAH_SOURCE_LABEL } from "./noahPrompts";
import coverGarden from "./assets/plaza/ancient-garden.jpg";
import coverAnimeCity from "./assets/plaza/anime-city.jpg";
import coverPerfume from "./assets/plaza/brand-perfume.jpg";
import coverCafeVlog from "./assets/plaza/cafe-vlog.jpg";
import coverCatKitchen from "./assets/plaza/cat-kitchen.jpg";
import coverHeadphones from "./assets/plaza/headphones.jpg";
import coverSciencePlanets from "./assets/plaza/science-planets.jpg";

export type PromptPick = {
  id: string;
  kind: "video" | "image";
  /** Category chip shown on the card + used by the 全部 / 视频 / 图片 filter. */
  category: "视频" | "图片";
  title: string;
  subtitle: string;
  tags: string[];
  cover: string;
  coverAlt: string;
  /** Optional preview MP4 (video prompts only). */
  video?: string;
  prompt: string;
  /** X source attribution (X video prompt cards only). */
  authorHandle?: string;
  sourceUrl?: string;
  /** v0.11.5: non-X attribution (e.g. NOAHVISUALSX prompt library). */
  sourceLabel?: string;
  /** Link back to the source library page (NOAHVISUALSX 提示词库). */
  sourcePageUrl?: string;
};

/** 创作精选 category pills — prompt cards only (no dead skill categories). */
export const PROMPT_CATEGORIES = ["全部", "视频", "图片"] as const;

/** Video prompt cards = the X featured Muse Video2 / Muse Video prompts. */
export const VIDEO_PROMPTS: PromptPick[] = X_FEATURED_PROMPTS.map((xp) => ({
  id: xp.id,
  kind: "video",
  category: "视频",
  title: xp.title,
  subtitle: xp.subtitle,
  tags: ["视频提示词", xp.authorHandle],
  cover: xp.cover,
  coverAlt: xp.coverAlt,
  video: xp.video,
  prompt: xp.prompt,
  authorHandle: xp.authorHandle,
  sourceUrl: xp.sourceUrl,
}));

/** 图片提示词 — curated still-image prompts, ready to load into the composer. */
export const IMAGE_PROMPTS: PromptPick[] = [
  {
    id: "img-garden-hanfu",
    kind: "image",
    category: "图片",
    title: "江南园林 · 汉服仕女",
    subtitle: "烟雨园林石桥边，青绿色襦裙回眸，柔焦人像",
    tags: ["古风", "人像"],
    cover: coverGarden,
    coverAlt: "图片提示词示例：江南园林石桥上穿浅粉汉服的女子",
    prompt:
      "一位温婉的年轻东方女子站在江南古典园林的石桥上，身穿浅粉色刺绣汉服襦裙，轻挽发髻、点缀一支素雅玉簪，微微侧身回眸看向镜头，神情恬静。背景是青瓦飞檐的亭台、垂柳与碧绿池水，远处薄雾氤氲，枝头点缀初春新绿。柔和的自然侧逆光，发丝与衣料边缘带淡淡轮廓光，空气感通透。85mm 人像镜头，浅景深，背景自然虚化，皮肤质感真实细腻，衣料刺绣纹理清晰。电影感调色，低饱和青绿与柔粉配色，写实摄影质感，竖构图 3:4，高细节，8K。",
  },
  {
    id: "img-anime-city",
    kind: "image",
    category: "图片",
    title: "晚霞都市 · 动漫少女",
    subtitle: "落日天际线前回望的黑发少女，新海诚式光影",
    tags: ["动漫", "壁纸"],
    cover: coverAnimeCity,
    coverAlt: "图片提示词示例：晚霞都市天际线前回望的黑发动漫少女",
    prompt:
      "动漫电影风格插画，一位黑色长发少女站在城市高处的观景台边，白色短袖上衣被晚风轻轻吹起，她侧身回望镜头，眼神清澈。背景是层层叠叠的都市高楼与远山天际线，黄昏晚霞把云层染成金橙、玫红与紫罗兰色，城市灯光刚刚亮起。新海诚式的高饱和晚霞与通透空气感，逆光勾勒发丝高光，云层细节丰富，远处有飞鸟掠过。精致赛璐璐上色与厚涂渐变结合，景深层次分明，画面干净无文字，竖构图 3:4，超细节壁纸级画质。",
  },
  {
    id: "img-perfume-ad",
    kind: "image",
    category: "图片",
    title: "暗调光影 · 香水广告",
    subtitle: "琥珀色香水瓶静物，金色光斑与利落投影",
    tags: ["产品", "静物"],
    cover: coverPerfume,
    coverAlt: "图片提示词示例：暗调光影下的琥珀色香水瓶静物广告",
    prompt:
      "高端香水产品广告摄影：一只琥珀色玻璃香水瓶置于深棕色台面上，瓶身切面折射出温暖金光，金属瓶盖质感精致。画面左侧有一束斜射的暖色硬光穿过百叶窗，在背景墙与台面上投下清晰的光影条纹，空气中漂浮细小的金色光尘与圆形光斑。周围点缀深色干花、琥珀晶石与一个小巧的玻璃香水滴管。暗调低键布光，对比强烈，香气氛围感，微距商业静物摄影，100mm 微距镜头，细节锐利，背景深棕渐变虚化，竖构图 3:4，高级质感，8K。",
  },
  {
    id: "img-cafe-morning",
    kind: "image",
    category: "图片",
    title: "窗边咖啡 · 治愈日常",
    subtitle: "晨光透过白纱帘，木桌上的一杯拿铁与可颂",
    tags: ["生活", "治愈"],
    cover: coverCafeVlog,
    coverAlt: "图片提示词示例：晨光窗边的拿铁咖啡、可颂与绿植的治愈日常画面",
    prompt:
      "治愈系生活方式摄影：靠窗的原木小桌上放着一杯拉花拿铁、一只刚出炉的牛角可颂和一本摊开的便签本，旁边有一小盆翠绿的多肉植物。白色亚麻纱帘被晨风轻轻吹起，柔和的清晨阳光透过窗户洒在桌面，形成温暖的光斑与柔长窗影。窗外是朦胧的街景与一簇淡粉色鲜花，背景温柔虚化。浅景深，奶油色调，日系胶片感，自然光摄影，生活气息浓厚，画面干净舒适，竖构图 3:4，高细节。",
  },
  {
    id: "img-cat-chef",
    kind: "image",
    category: "图片",
    title: "围裙橘猫 · 厨房做饭",
    subtitle: "3D 动画风橘猫大厨在温馨厨房里忙活",
    tags: ["萌宠", "3D"],
    cover: coverCatKitchen,
    coverAlt: "图片提示词示例：系着围裙的橘猫在温馨厨房里做饭的 3D 动画画面",
    prompt:
      "皮克斯风格 3D 动画电影画面：一只圆滚滚的橘色虎斑猫系着格子围裙，直立在温馨的小厨房木桌后，双爪捧着一只陶瓷碗正在搅拌面糊，表情专注又可爱，鼻尖沾了一点面粉。桌上摆着面团、鸡蛋、番茄、蘑菇与香草，背景是挂着厨具的木质橱柜和一扇洒进暖阳的小窗，窗台有绿植。柔和体积光，温暖明亮的家庭氛围，细腻的毛发与布料质感，圆润讨喜的角色造型，浅景深，电影级渲染，竖构图 3:4，超高细节。",
  },
  {
    id: "img-headphone-ecom",
    kind: "image",
    category: "图片",
    title: "橙色背景 · 耳机电商主图",
    subtitle: "纯色暖橙背景上的黑色头戴式耳机，硬朗投影",
    tags: ["电商", "主图"],
    cover: coverHeadphones,
    coverAlt: "图片提示词示例：橙色背景上的黑色头戴式降噪耳机电商主图",
    prompt:
      "电商主图摄影：一副哑光黑色头戴式无线降噪耳机悬浮摆放在纯色暖橙色背景中央，耳机头梁与耳罩角度自然立体，金属连接件与皮革耳垫纹理清晰可见，耳机右下方放着一条同色系黑色收纳袋。硬朗的侧上方棚拍光，在橙色背景上投下利落干净的深色投影，产品边缘带有细腻高光。极简构图，主体居中偏下，留出上方文字空间但画面中不出现任何文字，高饱和橙色与黑色强对比，商业产品摄影，细节锐利，1:1 方形构图，8K。",
  },
  {
    id: "img-solar-system",
    kind: "image",
    category: "图片",
    title: "太阳系 · 科普插画",
    subtitle: "书桌上的太阳系模型与星球轨道，知识感拉满",
    tags: ["科普", "插画"],
    cover: coverSciencePlanets,
    coverAlt: "图片提示词示例：书桌上的太阳系行星轨道模型科普插画",
    prompt:
      "科普插画风格：夜晚的书桌窗外是璀璨星空，桌上摆着一套精致的太阳系模型——发光的地球仪与环绕运行的各大行星轨道，土星环清晰可见，行星按比例错落排列。桌面上还有摊开的星图笔记、放大镜、一只小地球仪与玻璃烧杯，暖色台灯从左侧打亮桌面，窗外冷蓝色星光与室内暖光形成温柔对比。细腻厚涂插画质感，色彩通透，科学氛围浓厚，画面构图饱满有层次，竖构图 3:4，高细节。",
  },
];

/**
 * v0.11.5: NOAHVISUALSX 创作精选（24 张：11 视频 + 13 图片）— real preview
 * images downloaded once and bundled offline; attribution kept on every card.
 */
export const NOAH_VIDEO_PROMPTS: PromptPick[] = NOAH_PROMPTS.filter((p) => p.kind === "video");
export const NOAH_IMAGE_PROMPTS: PromptPick[] = NOAH_PROMPTS.filter((p) => p.kind === "image");

/** 创作精选 = 视频提示词 + 图片提示词（绝不混入技能模板）。 */
export const CREATION_PROMPTS: PromptPick[] = [
  ...VIDEO_PROMPTS,
  ...NOAH_VIDEO_PROMPTS,
  ...IMAGE_PROMPTS,
  ...NOAH_IMAGE_PROMPTS,
];

export { NOAH_PROMPTS, NOAH_PROMPTS_PAGE_URL, NOAH_SOURCE_LABEL };
