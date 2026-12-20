// Skill 中心: built-in skills (incl. the user's own dance-video-ref2v
// 舞蹈复刻 pack, distilled below with its real steps + hard
// constraints) plus the user's custom skills (agentSkills table).
// View detail / enable-disable / one-click run (hands the skill to
// the Agent panel and sends it) / import a custom skill by pasting
// or uploading .md files / delete custom skills.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type ApiResponse } from "./api";
import { PC_SKILLS } from "./pcSkills";
import {
IconArrowLeft,
IconCheck,
IconPlay,
IconPlus,
IconSearch,
IconSparkles,
IconTrash,
IconUpload,
IconWand,
IconX,
} from "./icons";

type CustomSkill = ApiResponse<typeof api, "listAgentSkills">["skills"][number];

export type BuiltinSkill = {
  name: string;
  desc: string;
  category: string;
  steps: string[];
  constraints: string[];
  runPrompt: string;
  source?: string;
  pinned?: boolean;
  // 花生式技能卡规格（2026-12-20 参考 huasheng.cn 补充）：卡片与
  // 详情直接写清要喂什么、产出什么、大概多久、什么规格。
  input?: string;
  output?: string;
  duration?: string;
  spec?: string;
  tags?: string[];
};

const CORE_SKILLS: BuiltinSkill[] = [
  {
    name: "舞蹈复刻",
    pinned: true,
    desc: "dance-video-ref2v：按参考舞蹈视频的风格、速度与流畅度复刻舞蹈，角色图锁脸锁服装，参考视频生视频，9:16 竖版成片",
    category: "舞蹈",
    steps: [
      "第1步 收集输入：参考舞蹈视频（上传/链接，设为参考视频节点）+ 角色图（严格角色参考）+ 目标时长；缺素材先建节点骨架并请你补充",
      "第2步 分析并锁三参数：风格（街舞/K-pop/Urban/手势舞/爵士/现代/Dancehall/拉丁/民族等）→ 节奏档位+BPM（<80慢/80-110中/110-135快/>135极快）→ 动作质感（Sharp利落/Fluid流畅），你的选择优先",
      "第2.2步 编舞：8拍乐句、每乐句一个主引擎、动力链衔接，每个动作带 SPEED: 与 FLOW: 标签，产出 CHOREOGRAPHY 行存进编舞表节点",
      "第3步 准备角色图：上传图为严格参考（同脸同服装），没上传则按描述/参考舞者生成，全身完整、轻微低角度仰拍",
      "第4步 生成第1段（默认5秒）：参考视频生视频，角色图锁脸锁服装 + 参考视频带动作/节奏，节奏锁定提示词 + AUDIO 行",
      "第5步 续段（每段默认10秒）：从上一段编舞结尾续编，不把上一段视频当参考（防复制），同角色同场景同节奏",
      "第6步 验证重试：抽帧查同人同装/构图/无慢动作静帧/动作可读/跟随参考，不合格自动重试最多2次",
      "第7步 段间决策：继续下一段或完成合成；第8步 合成成片：各段顺序拼接，保留片内音乐不另加BGM",
    ],
    constraints: [
      "锁脸锁服装：角色图定下后每段同一人物同一套服装，没明说绝不换装换人",
      "SPEED/FLOW：每个编舞动作必须带 SPEED:（snap/fast/moderate/slow/continuous+量）与 FLOW:（ease-in/ease-out/carry-through/rebound/weight-transfer）",
      "画幅固定 9:16 竖版；全身占竖幅约3/4（手势舞可半身）",
      "音乐匹配舞蹈节奏律动，绝不加打击音效（无 kick/snare/clap/hi-hat/重音打击声），每条提示词带 AUDIO 行",
      "给了详细剧本时剧本是唯一动作参考：逐字照用，不再问风格/节奏/质感，不叠加约束",
      "不复刻真人长相与受版权保护的角色/IP/歌曲；无参考模式是同风格同速度再创作，不能逐帧复刻",
    ],
    runPrompt:
      "/舞蹈复刻 按 dance-video-ref2v 技能做一条 9:16 竖版舞蹈视频：先盘点画布上的参考舞蹈视频和角色图（我 @引用/上传的优先），锁风格→节奏BPM→质感，编舞（每动作带 SPEED/FLOW）存编舞表节点，角色图锁脸锁服装，用参考视频生视频生成第1段，验证后按需要续段，最后合成成片。缺参考视频或角色图就先建好节点骨架并在汇报里告诉我补什么，不要编造素材。",
  },
  {
    name: "热舞导演",
    pinned: true,
    desc: "热舞短片导演：一张参考图 + 一句话 → 10 秒竖屏热舞，规格/构图/锚点/节拍轴全部锁死，手机直出质感，抽帧按名验收",
    category: "舞蹈",
    source: "热舞仓库",
    steps: [
      "第1步 收参考图 + 一句话：参考图定人物与服装（第0帧），一句话定场景/情绪；没选题就用服装×场景兜底矩阵挑一套",
      "第2步 锁规格：10秒 / 9:16竖屏 / 24fps，参考图作第0帧，整条不切镜头、不变焦",
      "第3步 锁构图：固定低机位，头顶在画面约28%处、鞋尖约90%处，全身入画；微屈膝起势，结尾向镜头走近一小步定格",
      "第4步 定锚点：人物五项（发型/服装/配饰/妆容/鞋子）+ 场景三项（地点/光线/背景元素）逐项写死，每段提示词逐字重复",
      "第5步 排节拍轴：0-2秒钩子动作抓眼 → 约5秒扭身回眸 → 9.2秒定格成封面帧，动作卡 BPM 节拍",
      "第6步 写手机直出质感：真实手机拍摄感，保留皮肤纹理/轻微噪点/环境光瑕疵，禁塑料感与过度磨皮",
      "第7步 生成10秒视频：参考图真实传入作首帧，锚点+构图+节拍轴全写进提示词",
      "第8步 抽帧验收：抽 0/2/5/9.2 秒帧逐项核对，按锚点名报偏差（哪项漂了），不合格只重做这一条",
    ],
    constraints: [
      "规格锁死：10s / 9:16 / 24fps / 参考图第0帧，不擅自改时长画幅",
      "构图锁死：固定低机位，头顶28%鞋尖90%，微屈膝起势、结尾走近一小步，不推拉摇移不切镜",
      "锚点五项（发型/服装/配饰/妆容/鞋子）+ 场景三项逐段逐字重复，绝不换装换人换场景",
      "节拍轴：0-2s钩子、约5s扭身回眸、9.2s定格封面，动作对齐 BPM",
      "手机直出质感：写真实缺点（皮肤纹理、轻微噪点、发丝碎光），禁塑料皮肤/过度磨皮/影棚精修感",
      "限制清单：不出现品牌Logo与可读文字、不加字幕水印、不多手指不变形、不复刻真人长相与受版权保护角色/歌曲",
      "验收按名报偏差：逐锚点核对并点名哪项漂移，不合格重做并说明改了什么",
      "选题兜底：没想法时按服装×场景矩阵选一套（如吊带裙×天台黄昏、工装裤×地下通道、旗袍改良×老街茶馆），选定后锚点照常锁死",
    ],
    runPrompt:
      "/热舞导演 按热舞短片导演技能做一条10秒竖屏热舞：先盘点画布上的参考图（我 @引用/上传的优先，它是第0帧），锁规格10s/9:16/24fps，锁构图（固定低机位、头顶28%鞋尖90%、微屈膝起势、结尾走近一小步），定人物五锚点（发型/服装/配饰/妆容/鞋子）+场景三项并逐段重复，排节拍轴（0-2s钩子、约5s扭身回眸、9.2s定格封面），手机直出质感禁塑料磨皮，生成后抽帧按锚点名验收报偏差。缺参考图就先建节点骨架并告诉我补图，选题没定就用服装×场景兜底矩阵挑一套并说明。",
  },
  {
    name: "口播包装",
    desc: "一段口播稿/录音 → 数字人口播画面+大字标题+关键词贴纸+配音，一条能直接发的竖版口播视频",
    category: "口播知识",
    input: "口播稿或一句话主题（可传人像图/录音）",
    output: "口播成片 + 封面",
    duration: "约 30–60 秒成片",
    spec: "9:16 竖版 · 字幕大字版",
    tags: ["口播", "带货", "知识分享"],
    steps: [
      "第1步 收稿：提取/扩写口播稿，拆成钩子句→观点句→收尾句，逐句标停顿与重音，建口播稿文本节点",
      "第2步 定画面：有人像图就锁同一人物做口播形象（asset），没有就按人设生成口播形象定版图",
      "第3步 排包装：每句对应大字标题/关键词贴纸/示意画面，写进分镜表（句号/时长/画面/大字/台词）",
      "第4步 生成口播视频：形象图为首帧，口型跟台词，关键词出现时机卡句首；配音按选定音色生成",
      "第5步 合成+封面：口播片段+配音入时间线合成，封面大字逐字锁定验字",
    ],
    constraints: [
      "台词逐字照稿，不擅自改观点和数据；扩写部分在汇报里标明",
      "大字/字幕文字逐字准确，关键词不遮脸，安全区内排版",
      "人物形象全程同一人同一服装；不复刻真人长相（除非用户传自己的图）",
      "卖点/功效只用用户给的，不编造不用违禁词",
    ],
    runPrompt:
      "/口播包装 把我的口播稿/主题做成竖版口播视频：先建口播稿节点拆钩子→观点→收尾逐句标停顿重音；盘点我 @引用/上传的人像图锁口播形象（没有就按人设生成定版图）；排分镜表（每句大字标题/关键词贴纸/示意画面）；生成口播视频（形象图首帧、口型跟台词）+ 按选定音色生成配音，最后合成成片并出封面。台词逐字照稿，大字逐字准确不遮脸。缺稿就用我的主题扩写并在汇报标明。",
  },
  {
    name: "手绘知识动画",
    desc: "一个知识点 → 白板手绘逐笔长出来，边画边讲，适合科普/历史/财经/育儿知识号",
    category: "口播知识",
    input: "知识点或讲解稿（可传参考图定画风）",
    output: "手绘动画成片 + 封面",
    duration: "约 45–90 秒成片",
    spec: "9:16 或 16:9 · 白板手绘风",
    tags: ["手绘", "科普", "白板"],
    steps: [
      "第1步 拆讲解稿：把知识点拆成 5–8 个画面节拍，每拍一句旁白对应一个手绘元素",
      "第2步 定画风：白底/米纸底、单色线条+一处强调色，建画风定版图（asset）锁全片",
      "第3步 逐拍分镜图：每拍一帧手绘图（元素只增不减、位置延续上一拍），引用画风定版生成",
      "第4步 逐拍视频：以分镜图为首帧，线条逐笔生长/手写标题，旁白音频按节拍生成",
      "第5步 合成：片段按节拍顺序+旁白入时间线，封面用最后一拍完整画面加大字",
    ],
    constraints: [
      "画面元素逐拍累积不跳变，同一元素位置大小不变",
      "图上只写关键词大字，逐字准确；长句进旁白不进画面",
      "画风全片统一（纸底/线条粗细/强调色），不混写实照片",
      "知识内容不编造数据出处；不确定的标待核实",
    ],
    runPrompt:
      "/手绘知识动画 把我的知识点做成白板手绘动画：拆讲解稿为5–8个画面节拍（每拍一句旁白+一个手绘元素），先建画风定版图锁纸底线条强调色，逐拍生成手绘分镜图（元素逐拍累积、位置延续），再逐拍生成逐笔生长视频+旁白音频，最后合成成片+封面。图上只写关键词大字逐字准确，知识不编造数据。",
  },
  {
    name: "推演讲解",
    desc: "一个问题/事件 → 假设→推演→结论的逻辑动画，箭头图表一步步推给观众看",
    category: "口播知识",
    input: "问题/事件/观点（可传资料图）",
    output: "推演讲解成片 + 封面",
    duration: "约 60–120 秒成片",
    spec: "16:9 或 9:16 · 图表动画",
    tags: ["推演", "逻辑", "财经历史"],
    steps: [
      "第1步 立问题：把主题写成一个明确问题，列已知条件与假设，建推演大纲文本节点",
      "第2步 拆推演链：条件→中间结论→再推演→最终结论，每步一句旁白+一个图表画面",
      "第3步 定视觉：深色/浅色信息图风定版（箭头/节点/高亮色），建定版图锁全片",
      "第4步 逐段生成：每步一张信息图分镜→图表生长动画视频，旁白按步生成",
      "第5步 合成+封面：按推演链顺序合成，封面写问题大字+结论钩子",
    ],
    constraints: [
      "推演每步标清是事实、假设还是推测，不把推测讲成定论",
      "数字/日期只用用户给的或可核实的，不编造数据",
      "图表文字简短逐字准确，箭头方向与逻辑一致",
      "结论留条件（什么情况下成立），不绝对化",
    ],
    runPrompt:
      "/推演讲解 把我的问题/事件做成推演讲解视频：先立问题列条件与假设，拆推演链（条件→中间结论→再推演→结论，每步一句旁白+一个图表画面），建信息图风定版锁视觉，逐段生成图表分镜图与生长动画+旁白，最后合成成片+封面。每步标清事实/假设/推测，数字不编造，结论带条件。",
  },
  {
    name: "资讯快报",
    desc: "一条资讯/热点 → 快讯口播+标题条+要点字幕，几分钟出一条能发的资讯短视频",
    category: "口播知识",
    input: "资讯原文/链接要点/一句话热点",
    output: "资讯快报成片 + 封面",
    duration: "约 20–45 秒成片",
    spec: "9:16 竖版 · 快讯字幕条",
    tags: ["资讯", "热点", "快讯"],
    steps: [
      "第1步 提炼要点：谁/何时/何事/影响四要素，拆成 3–5 条快讯句，建资讯稿节点并标来源",
      "第2步 定画面：主播形象或资讯背景定版图（asset），标题条版式全片统一",
      "第3步 逐句分镜：每句对应要点大字+相关画面，写进分镜表",
      "第4步 生成：口播/背景视频+快讯配音（语速偏快、咬字清楚）",
      "第5步 合成+封面：标题条+要点字幕入成片，封面大字写核心事实",
    ],
    constraints: [
      "事实只用用户给的原文，不添油加醋不编造细节和数据",
      "来源在稿里标明；未经证实的说法标「据称/待证实」",
      "标题不做标题党，不夸大影响；人名地名数字逐字准确",
      "不使用未授权的新闻画面冒充现场素材",
    ],
    runPrompt:
      "/资讯快报 把我的资讯做成快报短视频：提炼谁/何时/何事/影响拆3–5条快讯句建资讯稿并标来源，定主播/背景定版与标题条版式，逐句排要点大字分镜，生成口播视频+快讯配音，合成成片+封面。事实只用我给的原文，不编造，未证实标据称，标题不夸大。",
  },
  {
    name: "定格动画",
    desc: "一个小故事/产品 → 黏土/纸片/玩具定格风逐帧动画，手工感拉满",
    category: "口播知识",
    input: "小故事或产品图（可传角色图）",
    output: "定格动画成片 + 封面",
    duration: "约 15–40 秒成片",
    spec: "9:16 或 1:1 · 定格逐帧感",
    tags: ["定格", "黏土", "治愈"],
    steps: [
      "第1步 拆小剧场：故事拆 4–6 个定格节拍，每拍一个动作定点，建分镜表",
      "第2步 定材质角色：黏土/纸片/毛毡/玩具选一种，角色与场景定版图（asset）锁全片",
      "第3步 逐拍分镜图：每拍一帧定格画面，角色位置小步移动，引用定版生成",
      "第4步 逐拍视频：分镜图为首帧，低帧率顿挫感+轻微抖动，配旁白/音效",
      "第5步 合成+封面：按节拍拼接，封面用最萌一帧加大字",
    ],
    constraints: [
      "材质全片统一，角色造型不漂移，场景道具位置延续",
      "保留定格顿挫与手工痕迹，不做流畅 CG 感",
      "产品出镜时外观锁定产品图，不改款",
      "台词/旁白短句，画面讲故事优先",
    ],
    runPrompt:
      "/定格动画 把我的小故事/产品做成定格动画：拆4–6个定格节拍分镜，选一种材质（黏土/纸片/毛毡/玩具，没说默认黏土）建角色场景定版，逐拍生成定格分镜图（位置小步移动），逐拍生成低帧率顿挫视频+旁白音效，最后合成成片+封面。材质造型全片统一，保留手工感。",
  },
  {
    name: "知识口播",
    desc: "一个知识点 → 讲解员口播+示意图穿插，适合教育/职场/健康知识号日更",
    category: "口播知识",
    input: "知识点/讲解稿（可传人像图）",
    output: "知识口播成片 + 封面",
    duration: "约 40–90 秒成片",
    spec: "9:16 竖版 · 口播+示意图",
    tags: ["知识", "讲解", "日更"],
    steps: [
      "第1步 写讲解稿：钩子问题→核心概念→举例→一句总结，逐句标时长，建稿节点",
      "第2步 定讲解员：人像图锁形象或按人设生成定版，示意图画风一并定版",
      "第3步 排穿插：概念句配示意图、举例句配场景图，写进分镜表",
      "第4步 生成口播段+示意图段视频，配音按选定音色，字幕逐句对齐",
      "第5步 合成+封面：口播与示意交替合成，封面写知识点大字",
    ],
    constraints: [
      "讲解准确不误导；健康/法律/财经类加一句「仅供参考」口径",
      "示意图与台词对应，不用无关素材凑数",
      "字幕大字逐字准确，术语写法统一",
      "形象全程同一人；不复刻真人（除非用户传自己的图）",
    ],
    runPrompt:
      "/知识口播 把我的知识点做成讲解口播视频：写稿（钩子问题→核心概念→举例→总结）建稿节点，定讲解员形象与示意图画风，排口播/示意穿插分镜，生成口播段与示意图段视频+配音字幕，最后合成成片+封面。讲解准确，敏感领域加仅供参考口径，字幕逐字准确。",
  },
  {
    name: "故事绘本动画",
    desc: "一个小故事 → 绘本插画逐页动起来+旁白朗读，适合睡前故事/儿童内容",
    category: "口播知识",
    input: "故事梗概或全文（可传角色图）",
    output: "绘本动画成片 + 封面",
    duration: "约 60–120 秒成片",
    spec: "16:9 或 9:16 · 绘本插画风",
    tags: ["绘本", "故事", "儿童"],
    steps: [
      "第1步 分页：故事拆 6–10 页，每页一句旁白对应一幅画面，建分页稿节点",
      "第2步 定角色画风：主角设定图+绘本画风定版（asset），全书同一画风",
      "第3步 逐页插画：引用角色定版逐页生成，构图留旁白字幕区",
      "第4步 逐页微动视频：插画为首帧，云飘/水动/眨眼等小幅动态+旁白朗读",
      "第5步 合成+封面：按页顺序合成，封面用书名大字+主角图",
    ],
    constraints: [
      "主角长相服装全书一致，画风不跳变",
      "旁白照稿朗读，儿童内容语言简单、无惊吓画面",
      "不复刻受版权保护的绘本角色与画风原作",
      "字幕逐字准确，字号够大方便跟读",
    ],
    runPrompt:
      "/故事绘本动画 把我的故事做成绘本动画：分页6–10页（每页一句旁白一幅画）建分页稿，定主角设定与绘本画风，逐页生成插画再做小幅微动视频+旁白朗读，最后按页合成成片+封面。主角画风全书一致，儿童向语言简单无惊吓画面。",
  },
  {
    name: "产品讲解动画",
    desc: "一件产品 → 结构拆解/原理动画+卖点讲解，把看不见的优势讲明白",
    category: "口播知识",
    input: "产品图+卖点（可传结构资料）",
    output: "讲解动画成片 + 封面",
    duration: "约 30–60 秒成片",
    spec: "9:16 或 16:9 · 拆解动画",
    tags: ["产品", "原理", "电商"],
    steps: [
      "第1步 盘产品：产品图作定版，卖点逐条对应结构部位，建产品信息节点",
      "第2步 拆讲解链：外观→拆解/剖面→原理演示→使用场景→卖点收尾",
      "第3步 逐段分镜图：引用产品定版生成拆解/原理示意图，标注线与关键词",
      "第4步 逐段动画视频+讲解配音，标注出现时机卡台词",
      "第5步 合成+封面：按讲解链合成，封面产品大图+核心卖点大字",
    ],
    constraints: [
      "产品外观配色Logo锁定产品图，拆解结构不编造内部构造",
      "原理讲解只讲用户给的/常识性的，不虚构专利参数功效",
      "标注文字简短逐字准确，不遮产品主体",
      "不用绝对化违禁词，不贬低具体竞品",
    ],
    runPrompt:
      "/产品讲解动画 把我的产品做成讲解动画：产品图作定版、卖点逐条对应部位建产品信息节点，拆讲解链（外观→拆解剖面→原理演示→场景→收尾），逐段生成拆解示意图与动画视频+讲解配音，最后合成成片+封面。外观锁定，内部结构与参数不编造，不用违禁词。缺产品图先建骨架告诉我补图。",
  },
  { name: "短剧工作室", desc: "一句话/剧本/小说/电商商品 → 大纲→三视图/场景→分镜表→分镜图→镜头视频→配音→时间线", category: "短剧", steps: ["剧本大纲与分集", "资产区：角色三视图/场景/道具锁脸", "分镜表（秒级子镜头）", "逐镜分镜图（按三视图生成）", "镜头视频（分镜图为首帧）", "配音 + 时间线拼集"], constraints: ["分镜铁律：三视图→分镜图→镜头视频，缺一不可", "1–100集，多集先做第1集全链"], runPrompt: "/短剧工作室 用短剧工作室流水线做一集短剧：大纲→资产三视图/场景→分镜表→分镜图→镜头视频→配音→时间线。" },
  { name: "剧本医生", desc: "诊断节奏、钩子、人设与逻辑漏洞，给逐条修改建议", category: "短剧", steps: ["读引用/粘贴的剧本", "分节诊断：节奏/钩子/人设/逻辑漏洞", "逐条可执行修改建议 + 修改版大纲"], constraints: ["没有剧本先请你粘贴或 @引用，不编造诊断对象"], runPrompt: "/剧本医生 诊断我引用/粘贴的剧本：节奏、钩子、人设、逻辑漏洞，逐条给修改建议。" },
  { name: "视频反解", desc: "拆解参考视频的镜头与光影，生成分镜表+逐镜分镜图（有三视图就按三视图生成）", category: "视频", steps: ["抽帧分析画面/运镜/光影/节奏", "输出分镜表脚本节点", "逐镜分镜图 + 镜头视频节点"], constraints: ["拿不到视频文件不编造画面，先建空分镜表结构"], runPrompt: "/视频反解 反解我引用的参考视频，拆成分镜表+逐镜分镜图+镜头视频。" },
  { name: "创作分镜", desc: "三视图→分镜表→逐镜分镜图→镜头视频，内置运镜词典与景别", category: "视频", steps: ["确认/建角色三视图与场景资产", "分镜表（景别/运镜/画面/台词）", "逐镜分镜图 → 镜头视频"], constraints: ["已有三视图直接用，不重画新角色"], runPrompt: "/创作分镜 把我的想法拆成电影级分镜：三视图→分镜表→分镜图→镜头视频。" },
  { name: "剧情短片", desc: "标准工作流：想法-剧本-三视图-分镜表-分镜图-成片", category: "视频", steps: ["想法扩成故事梗概", "三视图/场景资产", "分镜表→分镜图→镜头视频→配音/BGM"], constraints: ["左→右连线成片链路"], runPrompt: "/剧情短片 按标准工作流做一条剧情短片：梗概→三视图→分镜表→分镜图→成片。" },
  { name: "剧本资产一站成片", desc: "剧本→三视图/场景→分镜图（按三视图生成）→视频，全链路一站成片", category: "视频", steps: ["脚本节点完整分镜表", "三视图/场景/道具资产图", "分镜图→镜头视频→配音/BGM"], constraints: ["先三视图、再分镜图、最后视频，绝不跳过分镜图"], runPrompt: "/剧本资产一站成片 把我的剧本/想法做成全链路成片。" },
  { name: "电影广告全能导演", desc: "按电影广告结构导演：钩子、产品特写、情绪收尾", category: "广告", steps: ["主体/产品设定图资产", "3秒钩子→特写→高潮→品牌收尾分镜", "分镜图→镜头视频"], constraints: ["写清镜头语言、光影与产品质感"], runPrompt: "/电影广告全能导演 按电影广告结构导演一条广告片。" },
  { name: "一站式营销视频创作", desc: "输入商品信息或推广需求，轻松做出 UGC 带货视频", category: "广告", steps: ["产品/人物设定图", "痛点钩子→展示→场景→卖点→行动号召", "分镜图→镜头视频→口播音频"], constraints: ["口播台词写进口播节点"], runPrompt: "/一站式营销视频创作 做一条 UGC 带货视频：钩子→展示→卖点→行动号召。" },
  { name: "角色三视图", desc: "正面 / 侧面 / 背面设定图，服装发型完全一致", category: "角色", steps: ["建图片节点，正/侧/背全身并排", "纯色背景设定图风格"], constraints: ["长相/发型/服装/体型三面完全一致"], runPrompt: "/角色三视图 为我的角色生成正面/侧面/背面三视图设定图。" },
  { name: "角色四视图", desc: "同一角色正/侧/背/面部特写，锁定长相与服装", category: "角色", steps: ["4个图片节点：正面/侧面/背面全身+面部特写", "2×2或竖排不重叠"], constraints: ["锁定同一长相、发型、服装、体型"], runPrompt: "/角色四视图 为同一角色建正/侧/背/面部特写四视图。" },
  { name: "微表情导演", desc: "人像微表情变化：眼神、嘴角、呼吸感的细腻表演", category: "角色", steps: ["建人像视频节点", "细写微表情变化时间点"], constraints: ["近景/特写、浅景深；有参考图作首帧"], runPrompt: "/微表情导演 做一条人像微表情视频：眼神、嘴角、呼吸感细腻变化。" },
  { name: "多机位九宫格", desc: "同一场景 9 个机位拼成一张图，风格光线一致", category: "图片", steps: ["建图片节点", "9机位3×3网格提示词"], constraints: ["同一场景同一主体，风格光线一致"], runPrompt: "/多机位九宫格 同一场景9个机位拼成3×3九宫格。" },
  { name: "光影校正", desc: "主光方向与氛围光校正，电影感布光", category: "图片", steps: ["基于引用图片建新图片节点", "只校正光影，保留主体构图"], constraints: ["原图作参考传入"], runPrompt: "/光影校正 校正我引用图片的光影，保留主体与构图。" },
  { name: "图片超分画质增强", desc: "对你提供的图片做高清增强，细节更锐、质感更好", category: "图片", steps: ["基于引用/上传图片建新图片节点", "高清增强：锐化/去噪/质感"], constraints: ["内容构图长相完全不变；没引用图先请你上传"], runPrompt: "/图片超分画质增强 对我引用的图片做高清画质增强，内容不变。" },
  {
    name: "电商套图",
    desc: "一张商品图出全套上架素材：白底图/场景图/主图套图5张/细节特写/规格图，风格配色光线统一",
    category: "电商",
    steps: [
      "第1步 盘点商品图与卖点：用我 @引用/上传的商品图作定版（asset），卖点/平台/价格从我的话里提取，缺商品图先建骨架请我补",
      "第2步 建商品信息文本节点：商品名/平台/价格/核心卖点逐条写清，下游每张图都引用它",
      "第3步 白底图：纯白背景、商品居中占80%、柔和投影、无文字水印，平台上架规范",
      "第4步 场景图+主图套图：生活化使用场景1张；主图5张（卖点/场景/细节/对比/规格）同一版式风格",
      "第5步 细节特写+规格图：材质做工近景、尺寸容量适用人群排版",
      "第6步 逐张生成并回填，汇报每张落点；不合格只重做那一张",
    ],
    constraints: [
      "商品外观锁定：款式/配色/材质/Logo 与商品图一模一样，只换背景场景版式，不改款不加配件",
      "卖点只写我给的，不编造功效/销量/评价/资质；不用绝对化违禁词（最/第一/国家级）",
      "图上文字简短准确无错别字；白底图无文字无水印无道具",
      "没商品图不凭空画一个冒充，先建节点骨架并告诉我补图",
    ],
    runPrompt:
      "/电商套图 为我的商品做全套上架素材：先盘点画布上我 @引用/上传的商品图（作定版资产）和卖点/平台/价格，建商品信息节点，再建白底图、场景图、主图套图（5张：卖点/场景/细节/对比/规格）、细节特写、规格图节点并逐张生成。商品外观配色Logo严格锁定商品图，只换背景场景版式；卖点只用我给的，不编造功效销量，不用违禁词。缺商品图先建骨架并告诉我补图。",
  },
  {
    name: "带货脚本",
    desc: "15-60秒口播带货脚本+分镜：痛点钩子→展示演示→卖点逐条→价格锚点→行动号召，可直接生成视频",
    category: "电商",
    steps: [
      "第1步 提取商品/卖点/价格/平台/目标人群，盘点画布商品图作定版",
      "第2步 写钩子：前3秒痛点/反差/好奇三选一，一句话戳中人",
      "第3步 拆分镜表：镜号/时长/景别/画面提示词/口播台词，台词口语化像真人安利",
      "第4步 卖点逐条对应演示动作，每条卖点有画面证据，不空喊",
      "第5步 价格锚点+行动号召收尾（点购物车/进直播间），建带货视频节点引用商品图与脚本",
      "第6步 按模式生成视频（9:16竖版），汇报脚本与视频落点",
    ],
    constraints: [
      "台词口语化，禁广告腔和念稿感；每句 ≤15 字方便口播",
      "卖点/价格只用我给的，不编造功效、销量、库存和原价折扣",
      "不用绝对化违禁词；食品/保健/美妆不写医疗功效承诺",
      "商品外观锁定商品图，视频里全程清晰露出",
    ],
    runPrompt:
      "/带货脚本 为我的商品写带货短视频脚本并生成：提取商品名/卖点/价格/平台，盘点商品图作定版，写15-30秒口播分镜表（0-3s痛点钩子→展示演示→卖点逐条带画面证据→价格锚点→行动号召），台词口语化每句≤15字，再建9:16带货视频节点引用商品图和脚本并生成。卖点价格只用我给的，不编造功效销量，不用违禁词。缺商品信息先在汇报里问清缺什么并建骨架。",
  },
  {
    name: "详情页设计",
    desc: "电商详情页长图分节设计：头图卖点→痛点→卖点图解→细节特写→规格参数→场景收尾",
    category: "电商",
    steps: [
      "第1步 盘点商品图/卖点/规格/平台，建商品信息节点",
      "第2步 规划分节：头图区/痛点区/卖点图解区/细节特写区/规格参数区/场景收尾区",
      "第3步 每节写清画面+文案（标题≤10字、正文≤30字），卖点逐条图解",
      "第4步 建详情页长图节点（竖版）生成整图，版式配色与主图统一",
      "第5步 检查文字准确性与卖点口径，汇报落点，不合格重做",
    ],
    constraints: [
      "规格参数只写我给的真实数据，没给的留空位标注待填，不编造参数",
      "卖点不夸大、不写医疗/功效承诺、不用绝对化违禁词",
      "商品外观锁定商品图；整图文字无错别字、层级清楚",
    ],
    runPrompt:
      "/详情页设计 为我的商品做电商详情页长图：盘点商品图/卖点/规格/平台，建商品信息节点，按头图卖点→痛点→卖点图解→细节特写→规格参数→场景收尾分节写清画面与文案，再建竖版详情页长图节点生成。规格只用我给的真实数据、没给的标待填，卖点不编造不用违禁词，商品外观锁定商品图。",
  },
  {
    name: "主图优化",
    desc: "诊断现有主图为什么不吸睛，给优化版：主体占比/卖点大字/配色对比/版式，出一张对比新版",
    category: "电商",
    steps: [
      "第1步 真实查看我 @引用的主图，逐项诊断：主体占比、卖点是否一眼可见、配色对比、文字层级、背景干扰",
      "第2步 建诊断文本节点：问题逐条+改法逐条，对应到画面位置",
      "第3步 建优化版主图节点：按改法重排（主体放大、卖点大字、背景简化、对比拉开）并生成",
      "第4步 新旧并排汇报差异点，说明为什么新版更抓点击",
    ],
    constraints: [
      "必须真实看图再诊断，不看标题编造问题",
      "商品外观锁定原图，只改版式/背景/文字层级，不改款",
      "卖点大字只用真实卖点，不用违禁词和夸大承诺",
      "没引用主图先请我上传/@引用，不凭空诊断",
    ],
    runPrompt:
      "/主图优化 优化我的电商主图：真实查看我 @引用的主图，逐项诊断主体占比/卖点可见度/配色对比/文字层级/背景干扰，建诊断节点逐条写问题与改法，再建优化版主图节点按改法生成（主体放大、卖点大字、背景简化），商品外观锁定原图只改版式。没引用图先告诉我补图，不要编造诊断。",
  },
  {
    name: "直播话术",
    desc: "直播带货全场话术：开场留人/产品讲解/憋单/逼单/答疑/下播，口语化可直接念",
    category: "电商",
    steps: [
      "第1步 提取商品/卖点/价格/福利/平台，盘点画布商品信息",
      "第2步 开场留人：30秒钩子+福利预告+关注引导，写3个版本轮换",
      "第3步 产品讲解：痛点→演示→卖点逐条→适合人群，带互动提问点",
      "第4步 憋单逼单：库存/时限/价格锚点话术（只用真实信息），上链接节奏点",
      "第5步 答疑库：价格/质量/售后/物流常见问题各2句应答；下播收尾话术",
      "第6步 全部写进文本节点分节排好，可直接照着念",
    ],
    constraints: [
      "口语化短句，像真人主播；每段标注时机（开场/上链接前/冷场时）",
      "库存/销量/原价/福利只用我给的真实信息，不编造不虚构紧迫感数据",
      "不用绝对化违禁词，不写功效承诺；平台规则敏感词避开",
    ],
    runPrompt:
      "/直播话术 为我的商品写直播带货话术包：提取商品/卖点/价格/福利/平台，分节写开场留人（3版轮换）、产品讲解（痛点→演示→卖点→人群，带互动点）、憋单逼单、答疑库（价格/质量/售后/物流）、下播收尾，口语化短句并标注使用时机，写进文本节点。库存销量原价只用我给的真实信息，不编造，不用违禁词。",
  },
  {
    name: "选品分析",
    desc: "选品决策分析：需求热度/竞争格局/利润空间/供应链/风险，给上架与否和打法建议",
    category: "电商",
    steps: [
      "第1步 收集品类/产品/进价/售价/平台信息，我给多少用多少，缺的标注待补",
      "第2步 需求分析：目标人群、使用场景、季节性、复购性",
      "第3步 竞争分析：同类价格带、差异化空间、内容打法（短视频/直播/图文）",
      "第4步 利润测算：售价-进价-平台扣点-运费-退货损耗，给毛利区间（按我给的数字算）",
      "第5步 风险清单：资质/违禁/售后/季节库存；结论：上/不上/小批量测款+测款打法",
      "第6步 写进分析文本节点，数字口径逐项标明来源（我给的/估算假设）",
    ],
    constraints: [
      "不编造平台销量/搜索量/竞品数据；没数据就写分析框架+待核实项",
      "利润只按我给的进价售价算，假设项明说，不承诺赚钱",
      "结论给条件式建议（什么情况下上、测款指标看什么），不替我拍板",
    ],
    runPrompt:
      "/选品分析 帮我分析这个品能不能上：收集品类/产品/进价/售价/平台，按需求（人群/场景/季节/复购）、竞争（价格带/差异化/内容打法）、利润（按我给的数字测算毛利区间）、风险（资质/违禁/售后/库存）分节分析，写进文本节点，最后给上/不上/小批量测款的条件式结论和测款指标。不编造销量搜索量等平台数据，没数据的标待核实，不承诺收益。",
  },
  {
    name: "白底图精修",
    desc: "商品图抠图换纯白底+精修：边缘干净、光影自然、平台上架规范，一张变标准白底图",
    category: "电商",
    steps: [
      "第1步 盘点我 @引用/上传的商品图，确认商品主体与角度",
      "第2步 建白底图节点：纯白背景、主体居中占80%、完整不裁切",
      "第3步 精修要求写进提示词：去杂物去水印、边缘无毛边、柔和投影、色彩还原不偏色",
      "第4步 生成并汇报落点；边缘或偏色不合格只重做这一张",
    ],
    constraints: [
      "商品外观/配色/Logo 与原图一模一样，不改款不美化变形",
      "纯白底无文字无水印无道具无人物",
      "没商品图先请我上传，不凭空生成商品冒充精修",
    ],
    runPrompt:
      "/白底图精修 把我的商品图做成标准白底图：用我 @引用/上传的商品图作参考，建白底图节点生成——纯白背景、主体居中占80%、完整不裁切、边缘干净无毛边、底部柔和投影、色彩还原不偏色、去杂物水印。商品外观配色Logo严格不变。没商品图先告诉我补图。",
  },
  {
    name: "模特上身图",
    desc: "商品上身/手持展示图：真人模特自然展示，商品锁定不变，场景衬托卖点",
    category: "电商",
    steps: [
      "第1步 盘点商品图/卖点/平台，定展示方式（女模特/男模特/手持/手部特写）",
      "第2步 建模特展示节点：姿态场景光线写清，商品是画面主体",
      "第3步 生成：真人自然、皮肤纹理真实、商品清晰完整",
      "第4步 汇报落点；商品变形或不清晰只重做这一张",
    ],
    constraints: [
      "商品款式配色Logo锁定商品图，上身效果真实不夸张变形",
      "不复刻任何真人长相；禁塑料磨皮和影棚假感",
      "服装类写清尺码感/垂感，食品美妆不写功效暗示画面",
    ],
    runPrompt:
      "/模特上身图 为我的商品做模特展示图：盘点商品图/卖点/平台，按我说的展示方式（没说默认女模特上身）建模特展示节点生成——真人自然展示、商品清晰完整是主体、场景干净衬托卖点、真实拍摄质感。商品外观严格锁定商品图，不复刻真人长相，禁塑料磨皮。缺商品图先建骨架告诉我补图。",
  },
  {
    name: "直播切片标题",
    desc: "直播切片文案包：10个钩子标题+封面大字5组+开场/憋单/逼单话术+话题标签",
    category: "电商",
    steps: [
      "第1步 提取商品/卖点/价格/平台，盘点画布商品信息",
      "第2步 切片标题10个：≤20字，痛点/反差/价格/场景钩子轮换",
      "第3步 封面大字5组：主标题≤8字+副标题≤12字",
      "第4步 话术：开场留人3句、憋单2句、逼单2句，口语化",
      "第5步 话题标签8个（品类+场景+人群），全部写进文本节点",
    ],
    constraints: [
      "标题卖点只用真实卖点和真实价格，不编造库存销量",
      "不用绝对化违禁词和功效承诺；标题不做标题党欺骗",
    ],
    runPrompt:
      "/直播切片标题 为我的商品写直播切片文案包：提取商品/卖点/价格/平台，写10个≤20字钩子标题（痛点/反差/价格/场景轮换）、5组封面大字（主≤8字+副≤12字）、开场留人3句+憋单2句+逼单2句、8个话题标签，写进文本节点。卖点价格只用真实信息，不编造库存销量，不用违禁词。",
  },
  {
    name: "种草笔记",
    desc: "小红书种草笔记全套：标题/正文/话题+配图节点（封面/场景/细节），真实分享感",
    category: "电商",
    steps: [
      "第1步 提取商品/卖点/使用感受/目标人群，盘点商品图",
      "第2步 标题5选1：关键词靠前、带场景或人群、口语化",
      "第3步 正文：真实分享结构（为什么买→怎么用→感受→适合谁→小缺点），分段带emoji克制使用",
      "第4步 配图节点：封面图（商品+场景氛围）/使用场景图/细节图，引用商品图生成",
      "第5步 话题标签5-8个，文案与配图落点一起汇报",
    ],
    constraints: [
      "真实分享口吻，不写硬广腔；缺点写一条真实的更可信（我没说就标注待我补）",
      "不编造使用效果和前后对比；美妆食品不写功效承诺",
      "商品外观锁定商品图；不用违禁词",
    ],
    runPrompt:
      "/种草笔记 为我的商品写小红书种草笔记全套：提取商品/卖点/感受/人群，写5个标题选1、正文按为什么买→怎么用→感受→适合谁→小缺点分段、5-8个话题标签，写进文本节点；再建封面图/场景图/细节图节点引用商品图生成。真实分享口吻不硬广，不编造效果，不用违禁词，商品外观锁定。",
  },
  {
    name: "艺术字助手",
    desc: "艺术字总入口：姓氏头像壁纸/海报/产品详情/直播展台/婚庆/贺卡/招牌/表情包，文案确认→风格锁定→小样多版→自动验字→定稿（错字重生成、验不过不交付）",
    category: "艺术字",
    steps: [
      "第1步 定用途与文案：确认做哪一类（姓氏/海报/产品详情/直播展台/婚庆/贺卡/招牌/表情包），主标题与副标题逐字写清，先建「文案与风格锁定」文本节点",
      "第2步 风格锁定：从霓虹/金属/书法/童趣/甜心/国潮/黑金/冰晶/火焰/水墨/像素/3D立体里锁一种，写清材质配色，整图只用这一种字效",
      "第3步 盘点参考图：产品/角色/样式参考图作定版资产连入成图节点，锁定主体外观配色；没有就纯文字生成，不凭空编主体",
      "第4步 小样多版：成图节点 count=2 或 4，同文案同风格换构图配色细节，一次出多版挑一版",
      "第5步 验字：生成后逐字核对图上文字与锁定文案，错字自动修字/重生成（最多3次），验不过不交付、不拿乱码图凑数",
      "第6步 定稿：选中版方向对了就在同一节点重生成高清定稿（不另建重复节点），汇报落点与验字结果",
    ],
    constraints: [
      "文案逐字锁定：主/副标题一个字不改不多不少，提示词逐字拆开写（共N字、第1字…），无错别字、无多余字母拼音、无乱码伪字、无水印",
      "自动验字：成图带 textLock 锁定文案，生成后逐字验字，错字修字/重生成最多3次，验不过如实失败不交付乱码图",
      "风格只锁一种，配色材质全图统一，不混搭字效；装饰不遮挡笔画，远看近看都读得清",
      "参考图主体严格锁定（产品外观/角色长相服装），只加字换背景；没参考图不冒充有主体",
      "顶栏「艺术字助手」按钮是表单版一键入口；本技能是对话版，适合边聊边改文案风格",
    ],
    runPrompt:
      "/艺术字助手 帮我做艺术字图：先问清/提取用途（姓氏头像壁纸/艺术字海报/产品详情/直播展台背景/婚庆请柬迎宾/节日贺卡/店铺招牌Logo字/表情包改字）、主标题与副标题原文、风格（霓虹/金属/书法/童趣/甜心/国潮/黑金/冰晶/火焰/水墨/像素/3D立体）和画幅，建「文案与风格锁定」文本节点逐字锁文案，再建成图图片节点（count=2 小样多版）连线生成；我 @引用/上传了参考图就锁定主体外观配色。文字逐字准确、无多余文字水印；enqueue 时 params 带 textLock 锁定主/副标题原文走自动验字，错字自动重生成、验不过不交付。信息缺失按最合理默认推进并在汇报里写明假设。",
  },
  {
    name: "姓氏头像壁纸",
    desc: "一个姓氏做主角的头像/壁纸：字形与花鸟祥云星光融合，副标题小字点缀，1:1 头像或 9:16 壁纸",
    category: "艺术字",
    steps: [
      "第1步 确认姓氏（或名字）、副标题（如张氏·平安喜乐）、想要的元素与风格，建文案与风格锁定节点",
      "第2步 建成图节点：姓氏大字居中占55%–65%，装饰围绕字形生长融合，副标题小字正下方居中",
      "第3步 小样2版生成挑一版；头像用1:1、壁纸用9:16，关键笔画不贴边",
    ],
    constraints: ["姓氏逐字准确、笔画完整不被装饰遮挡", "风格锁定一种（国潮/书法/甜心/霓虹等），背景不抢字"],
    runPrompt:
      "/姓氏头像壁纸 为我的姓氏做头像/壁纸艺术字：提取姓氏、副标题、元素偏好与风格（没说默认国潮纹样、1:1），建文案与风格锁定节点，再建姓氏成图节点 count=2 生成——姓氏大字居中占55%–65%、装饰与笔画融合、副标题小字下方居中。姓氏逐字准确笔画完整，无多余文字水印。",
  },
  {
    name: "艺术字海报",
    desc: "标题字即主视觉的活动/宣传海报：主题元素融入笔画，副标题交代时间地点，缩略图也读得清",
    category: "艺术字",
    steps: [
      "第1步 确认主标题、副标题（时间/地点/优惠）、主题氛围与风格，建文案与风格锁定节点",
      "第2步 建海报成图节点（默认3:4）：主标题艺术字占上半部或正中，主题元素融入笔画与背景",
      "第3步 小样2版挑一版定稿；优惠信息只用我给的，不编造折扣",
    ],
    constraints: ["标题逐字准确层级最强，副标题小一号排齐", "不编造活动时间地点价格；无多余文字水印"],
    runPrompt:
      "/艺术字海报 做一张艺术字海报：提取主标题、副标题（时间/地点/优惠）、主题氛围与风格（没说默认3D立体、3:4），建文案与风格锁定节点，再建海报成图节点 count=2 生成——主标题做艺术字主视觉、主题元素融入笔画背景、副标题下方排齐。文字逐字准确，不编造活动信息，无水印。",
  },
  {
    name: "产品详情艺术字",
    desc: "产品图+卖点大字的详情/主图：产品锁定不变，卖点做艺术字标题，副标题排规格卖点小字",
    category: "艺术字",
    steps: [
      "第1步 盘点商品图作定版、提取卖点大字与副标题卖点，建文案与风格锁定节点",
      "第2步 建详情成图节点（默认3:4）引用商品图：卖点大字层级最强，产品完整露出，背景衬托质感",
      "第3步 小样2版挑一版；卖点价格只用我给的真实信息",
    ],
    constraints: ["商品外观配色Logo严格锁定商品图，只换背景版式加字", "不编造功效销量价格，不用绝对化违禁词，文字无错别字"],
    runPrompt:
      "/产品详情艺术字 为我的产品做详情艺术字图：盘点我 @引用/上传的商品图作定版，提取卖点大字与副标题，建文案与风格锁定节点，再建详情成图节点（3:4、count=2）引用商品图生成——卖点大字做艺术字标题、产品完整露出、副标题小字排齐。商品外观严格锁定，卖点不编造不用违禁词。缺商品图先建骨架告诉我补图。",
  },
  {
    name: "直播展台背景",
    desc: "直播间背景墙艺术字：品牌大字做发光字/灯箱字，正中留白给主播产品，16:9 横版",
    category: "艺术字",
    steps: [
      "第1步 确认品牌/活动大字、副标题（开播时间/专场）、展台氛围与风格，建文案与风格锁定节点",
      "第2步 建展台成图节点（16:9）：大字在上部或两侧，正中留干净区域给主播产品",
      "第3步 小样2版挑一版；手机小窗里品牌名也要读得清",
    ],
    constraints: ["正中不堆字堆物，留主播位", "品牌名逐字准确；不编造开播时间与福利"],
    runPrompt:
      "/直播展台背景 做直播展台背景图：提取品牌/活动大字、副标题与氛围（没说默认霓虹发光、16:9），建文案与风格锁定节点，再建展台成图节点 count=2 生成——大字做发光字排在上部或两侧、正中留白给主播产品、货架灯光营造带货氛围。文字逐字准确，不编造开播信息。",
  },
  {
    name: "婚庆请柬迎宾",
    desc: "新人名字艺术字请柬/迎宾牌：花艺环绕、日期地点小字排齐，浪漫高级可打印",
    category: "艺术字",
    steps: [
      "第1步 确认新人名字、日期地点、婚礼氛围与风格，建文案与风格锁定节点",
      "第2步 建请柬成图节点（默认3:4）：名字居中层级最强，花艺轻盈环绕，日期小字下方居中",
      "第3步 小样2版挑一版；文字区干净方便打印",
    ],
    constraints: ["名字日期逐字准确，一个字不能错", "浪漫高级不俗艳；不自己编日期地点"],
    runPrompt:
      "/婚庆请柬迎宾 做婚庆请柬/迎宾艺术字：提取新人名字、日期地点与氛围（没说默认甜心奶油、3:4），建文案与风格锁定节点，再建请柬成图节点 count=2 生成——名字优雅艺术字居中、花艺环绕、日期地点小字下方排齐。名字日期逐字准确，不编造信息。",
  },
  {
    name: "节日贺卡艺术字",
    desc: "节日祝福大字贺卡：灯笼烟花花月融入字形，副标题写祝福，朋友圈缩略图也读得清",
    category: "艺术字",
    steps: [
      "第1步 确认祝福大字、副标题、节日与元素、风格，建文案与风格锁定节点",
      "第2步 建贺卡成图节点（默认3:4）：祝福大字居中偏上，节日元素与字形融合，底部留落款区",
      "第3步 小样2版挑一版定稿",
    ],
    constraints: ["祝福语逐字准确层级最强", "氛围浓不杂乱，无多余文字水印"],
    runPrompt:
      "/节日贺卡艺术字 做节日贺卡艺术字：提取祝福大字、副标题、节日元素与风格（没说默认国潮纹样、3:4），建文案与风格锁定节点，再建贺卡成图节点 count=2 生成——祝福大字做主视觉、节日元素融入字形、副标题小字下方居中、底部留落款区。文字逐字准确无水印。",
  },
  {
    name: "店铺招牌Logo字",
    desc: "店名招牌/Logo 艺术字：正面平视、字距均匀、远看认得出，副标题交代品类老店",
    category: "艺术字",
    steps: [
      "第1步 确认店名、副标题（品类/年头）、行业感觉与风格，建文案与风格锁定节点",
      "第2步 建招牌成图节点（默认16:9）：店名横排居中做招牌字，配小图形符号呼应行业，背景简洁衬字",
      "第3步 小样2版挑一版；可直接拿去做招牌或头像",
    ],
    constraints: ["店名逐字准确、结构稳不歪扭", "不冒用知名品牌字形与 Logo；不编造年头资质"],
    runPrompt:
      "/店铺招牌Logo字 为我的店铺做招牌/Logo 艺术字：提取店名、副标题、行业与感觉（没说默认书法笔意、16:9），建文案与风格锁定节点，再建招牌成图节点 count=2 生成——店名正面平视横排居中、字距均匀远看可辨、副标题小字下方、背景简洁。店名逐字准确，不冒用知名品牌。",
  },
  {
    name: "表情包改字",
    desc: "表情包大字：夸张表情角色配描边大字，情绪与文字互相放大，聊天小图也读得清",
    category: "艺术字",
    steps: [
      "第1步 确认表情包文字、角色/表情（或用我上传的角色图锁定）、风格，建文案与风格锁定节点",
      "第2步 建表情包成图节点（1:1）：角色占主体，大字排上部或下部描边醒目不挡脸",
      "第3步 小样2版挑一版；缩成聊天小图字仍清楚",
    ],
    constraints: ["文字逐字准确、描边醒目不挡脸", "有角色参考图保持同一角色；不复刻真人长相与受版权保护角色"],
    runPrompt:
      "/表情包改字 做表情包艺术字：提取文字、角色/表情与风格（没说默认童趣圆润、1:1），建文案与风格锁定节点，再建表情包成图节点 count=2 生成——夸张表情角色占主体、大字描边醒目排上部或下部不挡脸、背景简洁。我上传了角色图就锁定同一角色。文字逐字准确。",
  },
  {
    name: "锁头图批量",
    desc: "一张头图锁定整套设计（版式/背景/字体/装饰/配色），后面每行文字只换字批量出图，最多100张，逐张验字",
    category: "艺术字",
    steps: [
      "第1步 定头图：用我上传/指定的图作设计模板，建「头图锁定」节点锁定版式、背景、字体风格、装饰、配色、边框",
      "第2步 收文字：每行一条主标题（统一副标题可另给），一次最多100张，超过分批",
      "第3步 批量生成：每条文字一个图片节点引用头图生成，只换文字其它不变，逐张回填",
      "第4步 逐张验字+核对设计一致性：错字或版式跑偏自动重生成，验不过不交付，汇报完成/失败张数",
    ],
    constraints: ["除文字外其它一律不变：不换背景、不增删装饰、不改配色构图", "一次最多100张；每张逐字验字，错字重生成、验不过不交付", "顶栏「艺术字助手」里有「锁头图批量」模式可自助批量（队列进度/暂停/继续）"],
    runPrompt:
      "/锁头图批量 按头图锁定设计批量换字出图：用我上传/指定的头图作模板（版式/背景/字体风格/装饰/配色/边框全锁定），把我给的每行文字各生成一张（最多100张，超过分批说明），只变主标题文字、其它一律不变，头图旧文字不照抄；每张带 textLock 逐字验字并核对与头图设计一致，错字/跑偏自动重生成、验不过不交付。汇报完成/失败张数与落点。",
  },
  { name: "海报设计", desc: "生成更有创意的海报内容，擅长营销场景和节日热点", category: "设计", steps: ["建海报图片节点（默认竖版）", "主视觉+标题文字+营销氛围"], constraints: ["标题文字逐字锁定并自动验字，错字重生成、验不过不交付；可建备选版式"], runPrompt: "/海报设计 设计一张营销海报：主视觉+标题大字（逐字锁定原文，enqueue 带 textLock 自动验字）+氛围。" },
  { name: "品牌设计", desc: "根据公司名称、业务与客群，生成品牌 Logo 与视觉体系", category: "设计", steps: ["Logo方向图2个", "品牌色与字体说明", "应用场景图（名片/招牌/包装）"], constraints: ["先说清公司名、业务与客群"], runPrompt: "/品牌设计 为我的公司做品牌视觉：Logo方向+品牌色字体+应用场景。" },
  { name: "科普视频制作", desc: "输入科学问题或参考资料，生成画面直观、讲解易懂的科普视频", category: "视频", steps: ["讲解脚本分镜表", "分镜图→镜头视频", "讲解配音音频"], constraints: ["台词通俗易懂"], runPrompt: "/科普视频制作 把我的科学问题做成讲解视频链路。" },
  { name: "整理画布", desc: "按项目/分组语义重新排布节点，流程左→右、分区成泳道，不动内容", category: "画布", steps: ["按项目/分组语义分区", "区内左→右按创作流程分列", "只动位置，汇报分区结果"], constraints: ["不改内容、不删节点、不生成媒体"], runPrompt: "/整理画布 按项目/分组语义重新排布画布节点，只动位置。" },
];

// 电脑里盘点去重的 92 个 Skill 全部内置：用途 + 核心流程来自清单，
// 一键运行把技能要点发给 Agent。与核心技能按名称去重，舞蹈复刻置顶。
const PC_BUILTIN_SKILLS: BuiltinSkill[] = PC_SKILLS.map(([name, desc, category, steps]) => ({
  name,
  desc,
  category,
  steps,
  constraints: [
    "先盘点画布现有节点和 @引用的素材，能复用的资产（三视图/场景/产品图）不重画",
    "缺关键素材先建节点骨架并在汇报里说清补什么，不编造素材",
    "生成结果回填画布节点并连线，成片类技能最后合成并出封面",
  ],
  runPrompt: `/${name} 按「${name}」技能执行。用途：${desc}。核心流程：${steps.join(" → ")}。先盘点画布现有节点和我 @引用的素材，按流程在画布上建节点、连线并生成；缺素材先建骨架并在汇报里告诉我补什么，不要编造。`,
  source: "电脑",
}));

export const BUILTIN_SKILLS: BuiltinSkill[] = (() => {
  const seen = new Set<string>();
  const merged: BuiltinSkill[] = [];
  for (const skill of [...CORE_SKILLS, ...PC_BUILTIN_SKILLS]) {
    const key = skill.name.replace(/\s*v\d+(\.\d+)?(\s*pro)?$/i, "").trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(skill);
  }
  return merged.sort((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false));
})();

export const SKILL_CATEGORIES: string[] = [
  "全部",
  ...Array.from(new Set(BUILTIN_SKILLS.map((s) => s.category))),
];

const DISABLED_KEY = "canvas-skill-disabled-v1";

export function loadDisabledSkills(): Set<string> {
  try {
    const raw = localStorage.getItem(DISABLED_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function saveDisabledSkills(set: Set<string>) {
  try {
    localStorage.setItem(DISABLED_KEY, JSON.stringify([...set]));
  } catch {
    /* private mode: toggle still works for this session */
  }
}

// Parse a SKILL.md-style document: optional --- frontmatter with
// name/description, body becomes the template.
export function parseSkillMarkdown(text: string, fallbackName: string): { name: string; description: string; template: string } {
  let name = "";
  let description = "";
  let body = text.trim();
  const fm = body.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
  if (fm?.[1]) {
    for (const line of fm[1].split("\n")) {
      const m = line.match(/^(name|display_name|description)\s*:\s*(.+)$/i);
      if (!m) continue;
      const value = (m[2] ?? "").trim().replace(/^["']|["']$/g, "");
      if (/^description$/i.test(m[1] ?? "")) description = value;
      else if (!name) name = value;
    }
    body = body.slice(fm[0].length).trim();
  }
  if (!name) {
    const heading = body.match(/^#\s+(.+)$/m);
    name = heading?.[1]?.trim() || fallbackName;
  }
  if (!description) {
    const firstPara = body.split(/\n\s*\n/).find((p) => p.trim() && !p.trim().startsWith("#"));
    description = (firstPara ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  }
  return {
    name: name.replace(/^\//, "").slice(0, 40) || "自定义技能",
    description: description.slice(0, 500),
    template: body.slice(0, 20000),
  };
}

type SkillRow =
  | { kind: "builtin"; skill: BuiltinSkill }
  | { kind: "custom"; skill: CustomSkill };

export function SkillCenter({
  open,
  onClose,
  onRun,
  showToast,
}: {
  open: boolean;
  onClose: () => void;
  onRun: (name: string, template: string, prompt: string) => void;
  showToast: (msg: string) => void;
}) {
  const [custom, setCustom] = useState<CustomSkill[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"all" | "builtin" | "custom">("all");
  const [category, setCategory] = useState("全部");
  const [detail, setDetail] = useState<SkillRow | null>(null);
  const [disabled, setDisabled] = useState<Set<string>>(() => loadDisabledSkills());
  const [importing, setImporting] = useState(false);
  const [importText, setImportText] = useState("");
  const [importName, setImportName] = useState("");
  const [importError, setImportError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const fetchCustom = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listAgentSkills({});
      setCustom(res.skills);
    } catch {
      showToast("自定义技能没拉到，网络恢复后重开 Skill 中心");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (open) {
      setDetail(null);
      setImporting(false);
      setConfirmDelete(null);
      void fetchCustom();
    }
  }, [open, fetchCustom]);

  const toggleEnabled = useCallback(
    (name: string) => {
      setDisabled((cur) => {
        const next = new Set(cur);
        if (next.has(name)) {
          next.delete(name);
          showToast(`技能「${name}」已启用，Agent 技能菜单里能选`);
        } else {
          next.add(name);
          showToast(`技能「${name}」已停用，Agent 技能菜单里隐藏`);
        }
        saveDisabledSkills(next);
        return next;
      });
    },
    [showToast],
  );

  const rows = useMemo<SkillRow[]>(() => {
    const q = query.trim().toLowerCase();
    const builtin: SkillRow[] = BUILTIN_SKILLS.filter(
      (s) =>
        (category === "全部" || s.category === category) &&
        (!q ||
          s.name.toLowerCase().includes(q) ||
          s.desc.includes(q) ||
          s.category.includes(q) ||
          s.steps.some((step) => step.includes(q))),
    ).map((skill) => ({ kind: "builtin", skill }));
    const customRows: SkillRow[] = custom
      .filter((s) => !q || s.name.toLowerCase().includes(q) || s.description.includes(q))
      .map((skill) => ({ kind: "custom", skill }));
    if (tab === "builtin") return builtin;
    if (tab === "custom") return customRows;
    return [...builtin, ...customRows];
  }, [custom, query, tab, category]);

  const runRow = useCallback(
    (row: SkillRow) => {
      const name = row.skill.name;
      if (disabled.has(name)) {
        showToast(`技能「${name}」已停用，先点启用再运行`);
        return;
      }
      if (row.kind === "builtin") {
        onRun(name, "", row.skill.runPrompt);
      } else {
        onRun(
          name,
          row.skill.template,
          `/${name} 按这个技能执行${row.skill.description ? `：${row.skill.description}` : ""}。先盘点画布现有节点和我 @引用的素材，按技能模板的步骤在画布上建节点、连线并生成，缺素材就在汇报里告诉我补什么。`,
        );
      }
    },
    [disabled, onRun, showToast],
  );

  const saveImport = useCallback(
    async (parsed: { name: string; description: string; template: string }) => {
      if (!parsed.template.trim()) {
        setImportError("技能内容是空的，粘贴 SKILL.md 全文或选 .md 文件");
        return false;
      }
      setSaving(true);
      try {
        await api.createAgentSkill({
          name: parsed.name,
          description: parsed.description,
          template: parsed.template,
        });
        await fetchCustom();
        setImporting(false);
        setImportText("");
        setImportName("");
        setImportError("");
        setTab("custom");
        showToast(`技能「${parsed.name}」已导入，在 Skill 中心和 Agent 技能菜单里都能用`);
        return true;
      } catch (e) {
        setImportError(e instanceof Error ? e.message : "导入失败，再试一次");
        return false;
      } finally {
        setSaving(false);
      }
    },
    [fetchCustom, showToast],
  );

  const importFromPaste = useCallback(async () => {
    const parsed = parseSkillMarkdown(importText, importName.trim() || "自定义技能");
    if (importName.trim()) parsed.name = importName.trim().replace(/^\//, "").slice(0, 40);
    await saveImport(parsed);
  }, [importName, importText, saveImport]);

  const importFromFiles = useCallback(
    async (files: File[]) => {
      const mdFiles = files.filter((f) => /\.(md|markdown|txt)$/i.test(f.name) || f.type.startsWith("text/"));
      if (!mdFiles.length) {
        setImportError("只能导入 .md / .txt 技能文件");
        return;
      }
      try {
        const texts = await Promise.all(
          mdFiles.slice(0, 24).map(async (f) => ({ name: f.name, text: await f.text() })),
        );
        // A skill pack (SKILL.md + references): merge into one skill,
        // name/description from SKILL.md frontmatter when present.
        const main = texts.find((t) => /^skill\.md$/i.test(t.name)) ?? texts[0];
        if (!main) return;
        const parsed = parseSkillMarkdown(main.text, main.name.replace(/\.[^.]+$/, ""));
        if (texts.length > 1) {
          const merged = texts
            .map((t) => `## 文件：${t.name}\n\n${t.text.trim()}`)
            .join("\n\n---\n\n");
          parsed.template = merged.slice(0, 20000);
          if (merged.length > 20000) {
            showToast(`技能包共 ${texts.length} 个文件，内容超长已截取前 20000 字存入`);
          }
        }
        if (importName.trim()) parsed.name = importName.trim().replace(/^\//, "").slice(0, 40);
        await saveImport(parsed);
      } catch {
        setImportError("文件读取失败，换个文件再试");
      }
    },
    [importName, saveImport, showToast],
  );

  const deleteCustom = useCallback(
    async (skill: CustomSkill) => {
      try {
        await api.deleteAgentSkill({ id: skill.id });
        setCustom((list) => list.filter((s) => s.id !== skill.id));
        setConfirmDelete(null);
        setDetail(null);
        showToast(`技能「${skill.name}」已删除`);
      } catch (e) {
        showToast(e instanceof Error ? `删除失败：${e.message}` : "删除失败，再试一次");
      }
    },
    [showToast],
  );

  if (!open) return null;

  const detailName = detail?.skill.name ?? "";
  const detailDisabled = detail ? disabled.has(detailName) : false;

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/60 sm:items-center sm:p-4" role="dialog" aria-label="Skill 中心">
      <button type="button" aria-label="关闭 Skill 中心背景" className="absolute inset-0 cursor-default" onClick={onClose} />
      <section className="glass-strong sheet-up relative flex max-h-[100dvh] w-full max-w-3xl flex-col overflow-hidden sm:max-h-[92dvh] sm:rounded-[28px]">
        <header className="flex items-center gap-2 px-4 pb-2 pt-safe-offset-3 sm:pt-4">
          {detail ? (
            <button type="button" aria-label="返回技能列表" onClick={() => setDetail(null)}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/5 text-[var(--dim)] hover:text-white">
              <IconArrowLeft size={17} />
            </button>
          ) : (
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-cyan-300/15 text-cyan-200">
              <IconWand size={18} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-semibold">{detail ? `/${detailName}` : "Skill 中心"}</h2>
            <p className="truncate text-xs text-[var(--dim)]">
              {detail
                ? detail.kind === "builtin"
                  ? `内置技能 · ${detail.skill.category}${detail.skill.source ? ` · ${detail.skill.source}` : ""}`
                  : "自定义技能"
                : `内置 ${BUILTIN_SKILLS.length} 个 · 自定义 ${custom.length} 个，点一键运行直接发给 Agent`}
            </p>
          </div>
          {!detail && (
            <button type="button" aria-label="导入自定义 Skill" onClick={() => setImporting((v) => !v)}
              className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-cyan-300 px-3.5 text-sm font-semibold text-[#04121d] transition hover:brightness-110 active:scale-[0.98]">
              <IconPlus size={15} /> 导入技能
            </button>
          )}
          <button type="button" aria-label="关闭 Skill 中心" onClick={onClose}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/5 text-[var(--dim)] hover:text-white">
            <IconX size={16} />
          </button>
        </header>

        {!detail && (
          <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
            <div className="relative min-w-[180px] flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]">
                <IconSearch size={14} />
              </span>
              <input
                aria-label="搜索技能"
                value={query}
                placeholder="搜索技能（名称 / 说明 / 分类）"
                onChange={(e) => setQuery(e.target.value)}
                className="w-full rounded-full border border-white/10 bg-black/40 py-2.5 pl-9 pr-3 text-sm outline-none placeholder:text-[var(--dim)] focus:border-cyan-300/40"
              />
            </div>
            <div className="flex gap-1" role="group" aria-label="技能来源筛选">
              {(
                [
                  { value: "all", label: "全部" },
                  { value: "builtin", label: "内置" },
                  { value: "custom", label: "自定义" },
                ] as const
              ).map((item) => (
                <button key={item.value} type="button" aria-label={`筛选${item.label}技能`} aria-pressed={tab === item.value}
                  onClick={() => setTab(item.value)}
                  className={`min-h-10 rounded-full px-3.5 text-sm transition ${tab === item.value ? "bg-white font-semibold text-black" : "bg-white/5 text-[#c9c9d1] hover:bg-white/10"}`}>
                  {item.label}
                </button>
              ))}
            </div>
            <div className="flex w-full flex-wrap gap-1" role="group" aria-label="技能分类筛选">
              {SKILL_CATEGORIES.map((c) => {
                const count = c === "全部" ? BUILTIN_SKILLS.length : BUILTIN_SKILLS.filter((s) => s.category === c).length;
                return (
                  <button key={c} type="button" aria-label={`分类筛选：${c}（${count}个）`} aria-pressed={category === c}
                    onClick={() => setCategory(c)}
                    className={`min-h-9 rounded-full px-3 text-xs transition ${category === c ? "bg-cyan-300 font-semibold text-[#04121d]" : "bg-white/5 text-[#c9c9d1] hover:bg-white/10"}`}>
                    {c} {count}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {importing && !detail && (
          <div className="mx-4 mb-3 rounded-3xl border border-cyan-300/20 bg-black/30 p-3.5">
            <p className="text-sm font-semibold">导入自定义 Skill</p>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
              粘贴 SKILL.md 全文，或上传 .md 文件（技能包可多选，SKILL.md + 参考文件会合并成一个技能）。名称/说明会自动从 frontmatter 读取。
            </p>
            <input
              aria-label="导入技能名称（可空，自动读取）"
              value={importName}
              placeholder="技能名称（可空，自动从文件读取）"
              onChange={(e) => setImportName(e.target.value)}
              className="mt-2.5 w-full rounded-2xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm outline-none placeholder:text-[var(--dim)] focus:border-cyan-300/40"
            />
            <textarea
              aria-label="粘贴 Skill 内容"
              value={importText}
              placeholder={"粘贴 SKILL.md 全文，例如：\n---\nname: 我的技能\ndescription: 做什么\n---\n步骤一…"}
              onChange={(e) => setImportText(e.target.value)}
              rows={5}
              className="mt-2 w-full resize-y rounded-2xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm outline-none placeholder:text-[var(--dim)] focus:border-cyan-300/40"
            />
            {importError && <p className="mt-1.5 text-xs text-rose-300">{importError}</p>}
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button type="button" aria-label="保存粘贴的技能" disabled={saving} onClick={() => void importFromPaste()}
                className="flex min-h-11 items-center gap-1.5 rounded-full bg-cyan-300 px-4 text-sm font-semibold text-[#04121d] transition hover:brightness-110 disabled:opacity-50">
                <IconCheck size={15} /> {saving ? "导入中…" : "保存技能"}
              </button>
              <button type="button" aria-label="上传 Skill 文件导入" disabled={saving} onClick={() => fileRef.current?.click()}
                className="flex min-h-11 items-center gap-1.5 rounded-full bg-white/8 px-4 text-sm font-medium transition hover:bg-white/12 disabled:opacity-50">
                <IconUpload size={15} /> 上传 .md 文件（可多选）
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".md,.markdown,.txt,text/markdown,text/plain"
                multiple
                aria-label="选择 Skill 文件"
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files ? Array.from(e.target.files) : [];
                  e.target.value = "";
                  if (files.length) void importFromFiles(files);
                }}
              />
            </div>
          </div>
        )}

        <div className="agent-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-safe-offset-4">
          {detail ? (
            <div className="pb-4">
              <p className="text-sm leading-relaxed text-[#dbe4f2]">
                {detail.kind === "builtin" ? detail.skill.desc : detail.skill.description || "（没有说明）"}
              </p>
              {detail.kind === "builtin" && (detail.skill.input || detail.skill.output) && (
                <dl className="mt-3 grid grid-cols-2 gap-2 text-xs leading-relaxed">
                  {([
                    ["输入", detail.skill.input],
                    ["产出", detail.skill.output],
                    ["成片时长", detail.skill.duration],
                    ["规格", detail.skill.spec],
                  ] as const)
                    .filter(([, v]) => v)
                    .map(([label, value]) => (
                      <div key={label} className="rounded-2xl bg-white/4 px-3 py-2.5">
                        <dt className="font-semibold text-cyan-200">{label}</dt>
                        <dd className="mt-0.5 text-[#c9d4e6]">{value}</dd>
                      </div>
                    ))}
                </dl>
              )}
              {detail.kind === "builtin" && (
                <>
                  <h3 className="mt-4 text-sm font-semibold text-cyan-100">核心流程</h3>
                  <ol className="mt-2 space-y-2">
                    {detail.skill.steps.map((step, i) => (
                      <li key={i} className="flex gap-2.5 rounded-2xl bg-white/4 px-3 py-2.5 text-sm leading-relaxed">
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-cyan-300/15 text-xs font-bold text-cyan-200">{i + 1}</span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                  <h3 className="mt-4 text-sm font-semibold text-cyan-100">关键约束</h3>
                  <ul className="mt-2 space-y-1.5">
                    {detail.skill.constraints.map((c, i) => (
                      <li key={i} className="flex gap-2 text-sm leading-relaxed text-[#c9d4e6]">
                        <span className="mt-0.5 shrink-0 text-cyan-300"><IconCheck size={14} /></span>
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {detail.kind === "custom" && (
                <>
                  <h3 className="mt-4 text-sm font-semibold text-cyan-100">技能内容（Agent 按此执行）</h3>
                  <pre className="mt-2 max-h-[46dvh] overflow-y-auto whitespace-pre-wrap break-words rounded-2xl bg-black/40 p-3 text-xs leading-relaxed text-[#c9d4e6]">
                    {detail.skill.template}
                  </pre>
                </>
              )}
              <div className="mt-5 flex flex-wrap gap-2">
                <button type="button" aria-label={`一键运行技能：${detailName}`} disabled={detailDisabled}
                  onClick={() => runRow(detail)}
                  className="flex min-h-11 items-center gap-1.5 rounded-full bg-cyan-300 px-5 text-sm font-semibold text-[#04121d] transition hover:brightness-110 disabled:opacity-40">
                  <IconPlay size={15} /> 一键运行
                </button>
                <button type="button" aria-label={detailDisabled ? `启用技能：${detailName}` : `停用技能：${detailName}`}
                  aria-pressed={!detailDisabled} onClick={() => toggleEnabled(detailName)}
                  className={`flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition ${detailDisabled ? "bg-white/8 hover:bg-white/12" : "bg-emerald-300/15 text-emerald-200"}`}>
                  {detailDisabled ? "已停用 · 点启用" : "已启用 · 点停用"}
                </button>
                {detail.kind === "custom" &&
                  (confirmDelete === detail.skill.id ? (
                    <button type="button" aria-label={`确认删除技能：${detailName}`} onClick={() => void deleteCustom(detail.skill)}
                      className="flex min-h-11 items-center gap-1.5 rounded-full bg-rose-400 px-4 text-sm font-semibold text-black">
                      <IconTrash size={15} /> 确认删除
                    </button>
                  ) : (
                    <button type="button" aria-label={`删除技能：${detailName}`} onClick={() => setConfirmDelete(detail.skill.id)}
                      className="flex min-h-11 items-center gap-1.5 rounded-full bg-white/8 px-4 text-sm font-medium text-rose-200 transition hover:bg-white/12">
                      <IconTrash size={15} /> 删除
                    </button>
                  ))}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
                一键运行会打开 Agent 面板并直接发送带技能要点的消息；运行前可先在画布上选中/加入对话参考节点，或在 Agent 里 @引用素材。
              </p>
            </div>
          ) : rows.length === 0 ? (
            <div className="grid place-items-center px-4 py-14 text-center">
              <span className="text-[var(--dim)]"><IconSparkles size={28} /></span>
              <p className="mt-3 text-sm font-medium">{loading ? "正在加载技能…" : tab === "custom" ? "还没有自定义技能" : "没找到匹配的技能"}</p>
              <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--dim)]">
                {tab === "custom" ? "点右上角「导入技能」，粘贴 SKILL.md 或上传 .md 文件即可加入。" : "换个关键词试试，或点「导入技能」添加自定义 Skill。"}
              </p>
            </div>
          ) : (
            <div className="grid gap-2.5 pb-4 sm:grid-cols-2">
              {rows.map((row) => {
                const name = row.skill.name;
                const isDisabled = disabled.has(name);
                const desc = row.kind === "builtin" ? row.skill.desc : row.skill.description || "自定义技能（点详情看内容）";
                return (
                  <article key={`${row.kind}-${name}`} className={`rounded-3xl border border-white/8 bg-white/4 p-3.5 ${isDisabled ? "opacity-55" : ""}`}>
                    <div className="flex items-center gap-2">
                      <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">/{name}</h3>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${row.kind === "builtin" ? "bg-cyan-300/15 text-cyan-200" : "bg-amber-300/15 text-amber-200"}`}>
                        {row.kind === "builtin" ? `${row.skill.pinned ? "置顶 · " : ""}${row.skill.category}${row.skill.source ? ` · ${row.skill.source}` : ""}` : "自定义"}
                      </span>
                    </div>
                    <p className="mt-1.5 line-clamp-3 min-h-[3.75rem] text-xs leading-relaxed text-[var(--dim)]">{desc}</p>
                    {row.kind === "builtin" && (row.skill.input || row.skill.spec) && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#8fb8cc]">
                        输入：{row.skill.input} · 产出：{row.skill.output}
                        <br />
                        {row.skill.duration} · {row.skill.spec}
                      </p>
                    )}
                    {row.kind === "builtin" && row.skill.tags && (
                      <p className="mt-1.5 flex flex-wrap gap-1">
                        {row.skill.tags.map((tag) => (
                          <span key={tag} className="rounded-full bg-white/6 px-2 py-0.5 text-[11px] text-[#c9d4e6]">{tag}</span>
                        ))}
                      </p>
                    )}
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <button type="button" aria-label={`一键运行技能：${name}`} disabled={isDisabled} onClick={() => runRow(row)}
                        className="flex min-h-10 items-center gap-1 rounded-full bg-cyan-300 px-3.5 text-xs font-semibold text-[#04121d] transition hover:brightness-110 disabled:opacity-40">
                        <IconPlay size={13} /> 一键运行
                      </button>
                      <button type="button" aria-label={`查看技能详情：${name}`} onClick={() => setDetail(row)}
                        className="min-h-10 rounded-full bg-white/8 px-3.5 text-xs font-medium transition hover:bg-white/12">
                        详情
                      </button>
                      <button type="button" aria-label={isDisabled ? `启用技能：${name}` : `停用技能：${name}`} aria-pressed={!isDisabled}
                        onClick={() => toggleEnabled(name)}
                        className={`min-h-10 rounded-full px-3 text-xs font-medium transition ${isDisabled ? "bg-white/8 text-[var(--dim)]" : "bg-emerald-300/15 text-emerald-200"}`}>
                        {isDisabled ? "已停用" : "已启用"}
                      </button>
                      {row.kind === "custom" &&
                        (confirmDelete === row.skill.id ? (
                          <button type="button" aria-label={`确认删除技能：${name}`} onClick={() => void deleteCustom(row.skill)}
                            className="flex min-h-10 items-center gap-1 rounded-full bg-rose-400 px-3 text-xs font-semibold text-black">
                            <IconTrash size={13} /> 确认删除
                          </button>
                        ) : (
                          <button type="button" aria-label={`删除技能：${name}`} onClick={() => setConfirmDelete(row.skill.id)}
                            className="grid h-10 w-10 place-items-center rounded-full bg-white/8 text-rose-200 transition hover:bg-white/12">
                            <IconTrash size={14} />
                          </button>
                        ))}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
