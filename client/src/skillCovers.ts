// Skill 中心预览图（2026-12-20 用户要求每个技能加对应预览图）：
// 64 张主题封面由 media.image_gen 生成 4 张 4x4 图集后裁切，
// 字节自有（client/src/assets/skills/*.jpg，480px）。按技能名/说明
// 关键词优先匹配贴合主题的封面，无关键词时按分类池确定性选取，
// 同分类不同技能封面不全相同。218 个内置技能全覆盖，自定义技能
// 走同一函数（按名称/说明匹配，兜底导演工作台）。
import aerial from "./assets/skills/aerial.jpg";
import anime from "./assets/skills/anime.jpg";
import beach from "./assets/skills/beach.jpg";
import blueprint from "./assets/skills/blueprint.jpg";
import cafe from "./assets/skills/cafe.jpg";
import calligraphy from "./assets/skills/calligraphy.jpg";
import campus from "./assets/skills/campus.jpg";
import canvasnodes from "./assets/skills/canvasnodes.jpg";
import cat from "./assets/skills/cat.jpg";
import charactersheet from "./assets/skills/charactersheet.jpg";
import chess from "./assets/skills/chess.jpg";
import clay from "./assets/skills/clay.jpg";
import cyber from "./assets/skills/cyber.jpg";
import dance from "./assets/skills/dance.jpg";
import datachart from "./assets/skills/datachart.jpg";
import detailpage from "./assets/skills/detailpage.jpg";
import digital from "./assets/skills/digital.jpg";
import director from "./assets/skills/director.jpg";
import dramaancient from "./assets/skills/dramaancient.jpg";
import dramacity from "./assets/skills/dramacity.jpg";
import earbuds from "./assets/skills/earbuds.jpg";
import englishKids from "./assets/skills/english-kids.jpg";
import emoji from "./assets/skills/emoji.jpg";
import factory from "./assets/skills/factory.jpg";
import fashion from "./assets/skills/fashion.jpg";
import filmset from "./assets/skills/filmset.jpg";
import food from "./assets/skills/food.jpg";
import funny from "./assets/skills/funny.jpg";
import game from "./assets/skills/game.jpg";
import heritage from "./assets/skills/heritage.jpg";
import history from "./assets/skills/history.jpg";
import ingredients from "./assets/skills/ingredients.jpg";
import ink from "./assets/skills/ink.jpg";
import isometric from "./assets/skills/isometric.jpg";
import keynote from "./assets/skills/keynote.jpg";
import livestream from "./assets/skills/livestream.jpg";
import magazine from "./assets/skills/magazine.jpg";
import martial from "./assets/skills/martial.jpg";
import mecha from "./assets/skills/mecha.jpg";
import mvstage from "./assets/skills/mvstage.jpg";
import news from "./assets/skills/news.jpg";
import notebook from "./assets/skills/notebook.jpg";
import papercut from "./assets/skills/papercut.jpg";
import pixel from "./assets/skills/pixel.jpg";
import podcast from "./assets/skills/podcast.jpg";
import popart from "./assets/skills/popart.jpg";
import portrait from "./assets/skills/portrait.jpg";
import posterad from "./assets/skills/posterad.jpg";
import restaurant from "./assets/skills/restaurant.jpg";
import retrofilm from "./assets/skills/retrofilm.jpg";
import science from "./assets/skills/science.jpg";
import skincare from "./assets/skills/skincare.jpg";
import sports from "./assets/skills/sports.jpg";
import storefront from "./assets/skills/storefront.jpg";
import storyboard from "./assets/skills/storyboard.jpg";
import storybook from "./assets/skills/storybook.jpg";
import street from "./assets/skills/street.jpg";
import suspense from "./assets/skills/suspense.jpg";
import talking from "./assets/skills/talking.jpg";
import travel from "./assets/skills/travel.jpg";
import trophy from "./assets/skills/trophy.jpg";
import unboxing from "./assets/skills/unboxing.jpg";
import wedding from "./assets/skills/wedding.jpg";
import whitebg from "./assets/skills/whitebg.jpg";
import whiteboard from "./assets/skills/whiteboard.jpg";

const COVERS = {
  aerial,
  anime,
  beach,
  blueprint,
  cafe,
  calligraphy,
  campus,
  canvasnodes,
  cat,
  charactersheet,
  chess,
  clay,
  cyber,
  dance,
  datachart,
  detailpage,
  digital,
  director,
  dramaancient,
  dramacity,
  earbuds,
  englishKids,
  emoji,
  factory,
  fashion,
  filmset,
  food,
  funny,
  game,
  heritage,
  history,
  ingredients,
  ink,
  isometric,
  keynote,
  livestream,
  magazine,
  martial,
  mecha,
  mvstage,
  news,
  notebook,
  papercut,
  pixel,
  podcast,
  popart,
  portrait,
  posterad,
  restaurant,
  retrofilm,
  science,
  skincare,
  sports,
  storefront,
  storyboard,
  storybook,
  street,
  suspense,
  talking,
  travel,
  trophy,
  unboxing,
  wedding,
  whitebg,
  whiteboard,
} as const;

export type SkillCoverKey = keyof typeof COVERS;

// 关键词规则：顺序即优先级，先命中先用。匹配「名称 + 说明」。
const KEYWORD_RULES: Array<[RegExp, SkillCoverKey]> = [
  [/英语启蒙|英语动画|单词卡|跟读/, "englishKids"],
  [/舞蹈|热舞|编舞/, "dance"],
  [/K歌|MV|音乐|歌曲/, "mvstage"],
  [/猫|动物/, "cat"],
  [/武侠|舞剑|江湖/, "martial"],
  [/航拍|FPV/, "aerial"],
  [/旅拍|旅行|旅游/, "travel"],
  [/咖啡|vlog/i, "cafe"],
  [/表情包/, "emoji"],
  [/波普/, "popart"],
  [/赛博|霓虹|全息/, "cyber"],
  [/胶片/, "retrofilm"],
  [/运动|赛事|体育/, "sports"],
  [/播客/, "podcast"],
  [/游戏/, "game"],
  [/非遗|金线|刺绣/, "heritage"],
  [/整理画布|画布节点/, "canvasnodes"],
  [/搞笑|矫情|盘它|怼人/, "funny"],
  [/夯到拉|排行/, "trophy"],
  [/婚庆|请柬|红包/, "wedding"],
  [/艺术字|姓氏头像|贺卡|字体|FontDesign/, "calligraphy"],
  [/Logo|logo|招牌|品牌|徽章/, "storefront"],
  [/美妆|护肤/, "skincare"],
  [/模特|上身|服饰|cosplay|穿搭/, "fashion"],
  [/餐饮/, "restaurant"],
  [/食材|食品/, "ingredients"],
  [/美食/, "food"],
  [/直播/, "livestream"],
  [/白底/, "whitebg"],
  [/详情页|详情图/, "detailpage"],
  [/沙滩|海浪|沙印/, "beach"],
  [/发布会/, "keynote"],
  [/海报|易拉宝|展架/, "posterad"],
  [/数码|3C/, "digital"],
  [/开箱|好物|种草/, "unboxing"],
  [/历史人物|古人/, "history"],
  [/资讯|新闻|快报/, "news"],
  [/报刊|杂志/, "magazine"],
  [/数据|图表/, "datachart"],
  [/绘本|儿童/, "storybook"],
  [/黏土|定格/, "clay"],
  [/水墨|国风|国潮/, "ink"],
  [/像素/, "pixel"],
  [/剪纸|撕纸|拼贴/, "papercut"],
  [/蓝图|线稿/, "blueprint"],
  [/等距|微缩/, "isometric"],
  [/笔记本|手绘/, "notebook"],
  [/棋子/, "chess"],
  [/3D建模|建模科普|科普/, "science"],
  [/动漫|番剧|二游/, "anime"],
  [/机甲|怪兽|脑洞/, "mecha"],
  [/悬疑|惊悚|恐怖/, "suspense"],
  [/甜宠|校园|亲情/, "campus"],
  [/年代|工厂|八零/, "factory"],
  [/三视图|四视图|角色设定|角色卡|微表情|情绪导演/, "charactersheet"],
  [/分镜|故事板|反推|反解|机位|多宫格|九宫格/, "storyboard"],
  [/封面|人像|肖像|写真|影楼|美女|超写实|真人|随拍|手绘转|转手绘/, "portrait"],
  [/古装|宫廷|邵氏/, "dramaancient"],
  [/画板|推演|白板/, "whiteboard"],
  [/口播|讲解/, "talking"],
  [/路人|街头|跟拍/, "street"],
  [/潮流|快闪|大字报|宣传PV/, "cyber"],
  [/电影|影视|运镜/, "filmset"],
  [/电商|带货|商品|产品|选品|套图|主图|广告/, "earbuds"],
  [/短剧|剧本|剧情|小说/, "dramacity"],
  [/提示词|模板|专家|系统|规范|总纲|工作台|一键出片|工具箱|YouTube/, "director"],
];

// 分类兜底池：无关键词命中时按名称哈希在池内确定性选取。
const CATEGORY_POOLS: Record<string, SkillCoverKey[]> = {
  "口播知识": ["talking", "whiteboard", "news", "magazine", "datachart", "podcast"],
  "影视动漫": ["filmset", "anime", "mecha"],
  "趣味娱乐": ["funny", "emoji", "trophy"],
  "电商": ["earbuds", "digital", "detailpage", "livestream", "unboxing"],
  "音乐MV": ["mvstage", "dance"],
  "生活实拍": ["street", "cafe", "unboxing"],
  "潮流宣传": ["cyber", "popart", "posterad"],
  "带货广告": ["posterad", "earbuds", "skincare", "fashion", "food", "keynote"],
  "短剧影视": ["dramacity", "suspense", "retrofilm", "anime"],
  "动画风格": ["clay", "ink", "pixel", "papercut", "isometric", "notebook", "storybook"],
  "图片封面": ["portrait", "fashion", "travel", "restaurant", "popart"],
  "短剧": ["dramacity", "dramaancient", "campus", "suspense", "factory"],
  "视频": ["filmset", "storyboard", "director"],
  "广告": ["posterad", "keynote"],
  "角色": ["charactersheet", "portrait"],
  "图片": ["portrait", "storyboard", "digital"],
  "艺术字": ["calligraphy", "wedding"],
  "设计": ["posterad", "storefront", "calligraphy"],
  "画布": ["canvasnodes"],
  "舞蹈": ["dance"],
  "分镜反推": ["storyboard", "filmset"],
  "视频创作": ["filmset", "travel", "cat", "martial", "aerial", "mvstage"],
  "人像封面": ["portrait", "fashion"],
  "工具箱": ["director", "canvasnodes"],
  "英语启蒙": ["englishKids", "storybook"],
};

const NAME_OVERRIDES: Record<string, SkillCoverKey> = {
  "电商大师": "earbuds",
  "短剧大师": "dramacity",
  "脑洞造物局": "mecha",
  "舞蹈复刻": "dance",
  "热舞导演": "dance",
  "英语启蒙动画": "englishKids",
};

function hashOf(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

export function skillCover(name: string, desc: string, category: string): string {
  const override = NAME_OVERRIDES[name];
  if (override) return COVERS[override];
  const haystack = `${name} ${desc}`;
  for (const [pattern, key] of KEYWORD_RULES) {
    if (pattern.test(haystack)) return COVERS[key];
  }
  const pool = CATEGORY_POOLS[category] ?? ["director", "canvasnodes", "filmset"];
  return COVERS[pool[hashOf(name) % pool.length] ?? "director"];
}
