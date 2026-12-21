// 科幻导演台核心数据 — 新增文件（2026-12-21 移植 cinematic-sci-fi-director）。
// 数据源：技能 projects/A|B|C + prompts/master-*（逐字转录，未编造）；
// A/B 基准图已通过、C 进行中为 2026-12-21 项目现状标注。
export interface SciFiShot { id: string; scene: string; time: string; camera: string; imagePrompt: string; videoPrompt: string }
export interface SciFiFilm { key: string; title: string; english: string; theme: string; character: string; environment: string; palette: string; ending: string; music: string; refStatus: string; refs: Array<{ id: string; prompt: string }>; shots: SciFiShot[] }
export const SCIFI_FILMS: SciFiFilm[] = [
 {
  "key": "A",
  "title": "下一跳",
  "english": "THE NEXT STEP",
  "theme": "人类真正拥有火星的标志，是孩子开始在那里玩耍。",
  "character": "MIA，8岁，棕色眼睛，深棕色头发，珍珠白儿童密封宇航服，石墨灰关节，左肩黄色手绘太阳标记，透明球形头盔。",
  "environment": "火星定居社区，铁锈红地表，真实岩层，暖金色侧逆光，透明温室。",
  "palette": "#A64B32 #542D26 #E7E4DC #D7A35D",
  "ending": "WE GREW UP HERE. / 我们在这里长大。",
  "music": "Original mysterious electronic pulse evolving into delicate piano and warm orchestral strings, 72 BPM, hopeful, intimate, no vocals.",
  "refStatus": "基准图已通过",
  "refs": [
   {
    "id": "A-REF-01",
    "prompt": "MIA full-body child-sized EVA suit reference"
   },
   {
    "id": "A-REF-02",
    "prompt": "MIA close-up portrait behind transparent helmet"
   },
   {
    "id": "A-REF-03",
    "prompt": "Mars recreation area and hopscotch ground"
   },
   {
    "id": "A-REF-04",
    "prompt": "Mature realistic human settlement on Mars"
   }
  ],
  "shots": [
   {
    "id": "A01",
    "scene": "石子撞击火星红土",
    "time": "0—2秒",
    "camera": "100mm超微距",
    "imagePrompt": "Dark basalt pebble above red Martian regolith.",
    "videoPrompt": "Pebble impacts soil; fine grains follow ballistic arcs."
   },
   {
    "id": "A02",
    "scene": "白色宇航靴落地",
    "time": "2—5秒",
    "camera": "85mm低机位",
    "imagePrompt": "White EVA boot beside the same dark pebble.",
    "videoPrompt": "Boot compresses soil; camera slides sideways."
   },
   {
    "id": "A03",
    "scene": "手套收紧",
    "time": "5—8秒",
    "camera": "85mm局部特写",
    "imagePrompt": "White glove and yellow sun shoulder patch.",
    "videoPrompt": "Fingers tighten gently; slow camera push-in."
   },
   {
    "id": "A04",
    "scene": "单脚跃起",
    "time": "8—11秒",
    "camera": "35mm向上跟拍",
    "imagePrompt": "One EVA boot planted, one raised.",
    "videoPrompt": "Supporting leg bends and pushes upward."
   },
   {
    "id": "A05",
    "scene": "低重力腾空",
    "time": "11—14秒",
    "camera": "50mm侧后方",
    "imagePrompt": "Astronaut airborne against Martian ridges.",
    "videoPrompt": "Reach the jump apex, then descend naturally."
   },
   {
    "id": "A06",
    "scene": "白色方格出现",
    "time": "14—17秒",
    "camera": "50mm地面跟踪",
    "imagePrompt": "White boot above an irregular mineral line.",
    "videoPrompt": "Boot lands; track sideways to reveal a square."
   },
   {
    "id": "A07",
    "scene": "俯拍跳房子",
    "time": "17—20秒",
    "camera": "24mm垂直俯拍",
    "imagePrompt": "Complete hopscotch grid and child astronaut.",
    "videoPrompt": "One controlled hop; camera rises vertically."
   },
   {
    "id": "A08",
    "scene": "孩子露出笑脸",
    "time": "20—23秒",
    "camera": "85mm面部特写",
    "imagePrompt": "MIA behind a transparent sealed helmet visor.",
    "videoPrompt": "Head turns slightly; reflection reveals a smile."
   },
   {
    "id": "A09",
    "scene": "火星家园全景",
    "time": "23—27秒",
    "camera": "24mm超广角",
    "imagePrompt": "Two children playing near a mature Mars settlement.",
    "videoPrompt": "Pull back and rise to reveal the community."
   },
   {
    "id": "A10",
    "scene": "石子再次抛起",
    "time": "27—30秒",
    "camera": "100mm微距",
    "imagePrompt": "White glove holding the original basalt pebble.",
    "videoPrompt": "Release the pebble; end as it begins falling."
   }
  ]
 },
 {
  "key": "B",
  "title": "最后一盏灯",
  "english": "THE LAST LIGHT",
  "theme": "机器人用自己最后的能源照亮人类归途。",
  "character": "L-07，工业黄色四足维护机器人，两只机械臂，琥珀色横向光学传感器，左前腿损坏，胸部矩形可拆卸能源舱。",
  "environment": "火星深夜荒原，废弃维护基地，导航信标塔，独立储能的分布式导航灯。",
  "palette": "#080D17 #182737 #B48532 #FF9B32",
  "ending": "SOMEONE HAD TO LEAVE THE LIGHT ON. / 总得有人，为后来者留一盏灯。",
  "music": "Original restrained metallic ambience and strings, 60 BPM, near silence before a warm orchestral climax.",
  "refStatus": "基准图已通过",
  "refs": [
   {
    "id": "B-REF-01",
    "prompt": "L-07 full-body quadrupedal maintenance robot"
   },
   {
    "id": "B-REF-02",
    "prompt": "Removable rectangular battery compartment"
   },
   {
    "id": "B-REF-03",
    "prompt": "Abandoned Mars navigation beacon tower"
   },
   {
    "id": "B-REF-04",
    "prompt": "Thousands of amber route lights across Mars"
   }
  ],
  "shots": [
   {
    "id": "B01",
    "scene": "光学传感器启动",
    "time": "0—2秒",
    "camera": "100mm微距",
    "imagePrompt": "Cracked horizontal optical sensor.",
    "videoPrompt": "Amber light activates with one subtle flicker."
   },
   {
    "id": "B02",
    "scene": "损坏机械腿前进",
    "time": "2—5秒",
    "camera": "低机位跟拍",
    "imagePrompt": "Damaged front-left mechanical leg.",
    "videoPrompt": "Mechanism completes one hesitant step."
   },
   {
    "id": "B03",
    "scene": "独自穿越基地",
    "time": "5—8秒",
    "camera": "24mm大全景",
    "imagePrompt": "Tiny yellow robot in an abandoned outpost.",
    "videoPrompt": "Robot slowly crosses the empty landscape."
   },
   {
    "id": "B04",
    "scene": "仰望信标塔",
    "time": "8—11秒",
    "camera": "仰拍",
    "imagePrompt": "Robot beneath an enormous unlit beacon.",
    "videoPrompt": "Sensor tilts upward; camera follows its gaze."
   },
   {
    "id": "B05",
    "scene": "打开能源舱",
    "time": "11—14秒",
    "camera": "机械特写",
    "imagePrompt": "Weathered chest compartment and locking rails.",
    "videoPrompt": "Protective panels open on functional hinges."
   },
   {
    "id": "B06",
    "scene": "取出最后电池",
    "time": "14—17秒",
    "camera": "85mm近景",
    "imagePrompt": "Gripper holding a rectangular amber battery.",
    "videoPrompt": "Pull battery outward along fixed rails."
   },
   {
    "id": "B07",
    "scene": "电池插入信标",
    "time": "17—20秒",
    "camera": "固定近景",
    "imagePrompt": "Battery aligned with the beacon socket.",
    "videoPrompt": "Insert battery; optical sensor fades to black."
   },
   {
    "id": "B08",
    "scene": "信标点亮",
    "time": "20—23秒",
    "camera": "逆光中景",
    "imagePrompt": "Motionless robot below the navigation beacon.",
    "videoPrompt": "Warm beacon light gradually illuminates robot."
   },
   {
    "id": "B09",
    "scene": "万盏灯依次亮起",
    "time": "23—27秒",
    "camera": "24mm升高",
    "imagePrompt": "Dark navigation route and distant convoy.",
    "videoPrompt": "Independent lamps illuminate sequentially."
   },
   {
    "id": "B10",
    "scene": "车灯映入眼睛",
    "time": "27—30秒",
    "camera": "100mm微距",
    "imagePrompt": "Dark cracked optical glass with headlights.",
    "videoPrompt": "Reflections sweep across inactive robot sensor."
   }
  ]
 },
 {
  "key": "C",
  "title": "退货",
  "english": "RETURN TO EARTH",
  "theme": "地球被判定为不合格商品，却被外星孩子救下。",
  "character": "NOA，原创外星幼体，乳白色半透明生物皮肤，两枚深色椭圆感光器官，每只手三根手指，颈部青蓝色发光纹理。",
  "environment": "巨型行星质量检测中心，陶瓷白结构，银色机械装置，黑色回收通道，透明收藏柜。",
  "palette": "#EDF1F4 #AEB7C2 #155DA3 #FF3535",
  "ending": "GOOD THING SOMEONE STILL BELIEVES IN US. / 幸好，还有谁愿意相信我们。",
  "music": "Original minimalist mechanical electronic score, 110 BPM, dry pause and restrained playful pizzicato.",
  "refStatus": "基准图进行中（另一对话生成中，勿重复生成）",
  "refs": [
   {
    "id": "C-REF-01",
    "prompt": "Original translucent alien child NOA"
   },
   {
    "id": "C-REF-02",
    "prompt": "Three-fingered ceramic mechanical gripper"
   },
   {
    "id": "C-REF-03",
    "prompt": "Minimalist planetary quality inspection facility"
   },
   {
    "id": "C-REF-04",
    "prompt": "Miniature Earth and transparent collection cabinet"
   }
  ],
  "shots": [
   {
    "id": "C01",
    "scene": "机械夹爪闭合",
    "time": "0—2秒",
    "camera": "微距",
    "imagePrompt": "Three ceramic robotic fingers and a dark sphere.",
    "videoPrompt": "Fingers close precisely around the sphere."
   },
   {
    "id": "C02",
    "scene": "检测中心全景",
    "time": "2—5秒",
    "camera": "24mm对称广角",
    "imagePrompt": "Immense white inspection platform.",
    "videoPrompt": "Lower sphere while camera retreats."
   },
   {
    "id": "C03",
    "scene": "蓝色扫描光",
    "time": "5—8秒",
    "camera": "微距环绕",
    "imagePrompt": "Blue scanning beam across dark spherical shell.",
    "videoPrompt": "Beam moves steadily across the surface."
   },
   {
    "id": "C04",
    "scene": "保护层透明",
    "time": "8—11秒",
    "camera": "推进特写",
    "imagePrompt": "Oceans and clouds beneath transparent shell.",
    "videoPrompt": "Reveal the miniature living Earth."
   },
   {
    "id": "C05",
    "scene": "完整地球出现",
    "time": "11—14秒",
    "camera": "正面中景",
    "imagePrompt": "Detailed Earth between precision gripper fingers.",
    "videoPrompt": "Make a subtle wrist inspection adjustment."
   },
   {
    "id": "C06",
    "scene": "不合格警告",
    "time": "14—17秒",
    "camera": "正面固定",
    "imagePrompt": "Blank diagnostic panel beside Earth.",
    "videoPrompt": "Red warning activates; keep display blank."
   },
   {
    "id": "C07",
    "scene": "显示故障原因",
    "time": "17—20秒",
    "camera": "诊断面板特写",
    "imagePrompt": "Empty diagnostic display with red edge light.",
    "videoPrompt": "Hold stable for post-production typography."
   },
   {
    "id": "C08",
    "scene": "移向回收通道",
    "time": "20—23秒",
    "camera": "俯拍后撤",
    "imagePrompt": "Gripper carrying Earth toward a black chute.",
    "videoPrompt": "Arm moves toward opening and pauses above it."
   },
   {
    "id": "C09",
    "scene": "外星孩子救下地球",
    "time": "23—27秒",
    "camera": "50mm中景",
    "imagePrompt": "NOA reaching for the miniature Earth.",
    "videoPrompt": "Release sphere into NOA hands; NOA looks back."
   },
   {
    "id": "C10",
    "scene": "收藏柜揭示",
    "time": "27—30秒",
    "camera": "广角拉远",
    "imagePrompt": "NOA and transparent planetary collection cabinet.",
    "videoPrompt": "Place Earth inside compartment and close cabinet."
   }
  ]
 }
];
export const SCIFI_MASTER_IMAGE = "Premium original live-action science-fiction cinema,\nphotorealistic large-format digital photography,\nphysically plausible lighting, realistic material\nresponse, professional production design, subtle\nfilm grain, restrained color grading and natural\nlens imperfections.\n\nMeaningful foreground, midground and background,\nbelievable scale, realistic surface wear,\nphysically accurate shadows and reflections,\nnatural depth of field and coherent geometry.\n\nAuthentic engineering details, cinematic composition,\n16:9 landscape frame.";
export const SCIFI_MASTER_VIDEO = "Use the approved reference image as the visual anchor.\nPreserve the identity, proportions, costume, geometry,\nmaterials, lighting direction and environment.\n\nPerform one clearly defined primary action.\nMaintain smooth natural movement and realistic inertia.\nUse a controlled cinematic camera movement.\n\nKeep spatial continuity throughout the shot.\nPreserve all important details from first to last frame.\n\nAvoid sudden subject replacement, camera teleportation,\nunmotivated zooms, unstable textures, flickering,\nmorphing or physically impossible movement.";
export const SCIFI_NEGATIVE = "Avoid cartoon aesthetics, plastic surfaces,\ncheap CGI, excessive bloom, oversaturation,\nrandom holograms, unnecessary neon lights,\nunreadable text, watermarks, duplicated characters,\nmalformed anatomy, extra fingers, missing limbs,\nimpossible joints, distorted reflections,\ninconsistent shadows, unstable backgrounds,\ntemporal flicker, object disappearance,\nunmotivated camera motion and geometric distortion.";
export const SCIFI_STAGES = ["创意策划","导演方案与分镜","工具可用性验证","用量与费用预估","预算批准","基准图","分镜关键帧","可视化分镜确认","逐镜生成视频","归档与逐镜审核","剪辑声音字幕","最终审核交付"];
export const SCIFI_GATES = [
  { id: "concept", label: "① 创意及制作方案确认" },
  { id: "budget", label: "② 实际积分/货币预算确认" },
  { id: "storyboard", label: "③ 正式分镜图片确认" },
  { id: "model", label: "④ 更换指定模型确认（已批准 Muse 原生路线）" },
  { id: "overrun", label: "⑤ 超出已确认预算/时间须再确认" },
];
export const SCIFI_BUDGET_TIERS = [
  { name: "首轮", images: 42, clips: 30, seconds: 150 },
  { name: "推荐", images: 63, clips: 42, seconds: 210 },
  { name: "理论上限", images: 126, clips: 90, seconds: 450 },
];
export const SCIFI_QC = "逐镜审片100分制：写实电影质感15/构图光影10/人物道具一致性15/动作自然15/物理合理10/几何稳定10/时间连续无闪烁10/叙事10/剪辑适用5。90-100采用，85-89后期修复复核，75-84预算允许才重试，<75不得作最终素材。未实际看过的素材标未审核。";
export const SCIFI_DELIVERY = ["最终MP4成片（1920x1080/24fps/720帧/30秒）","全部分镜图片","原始视频素材","图片及视频生成提示词","逐镜审片报告","实际费用/用量记录","后期处理配置及字幕文件"];
export const SCIFI_AGENT_TEMPLATE = "科幻导演（cinematic-sci-fi-director / PROJECT HUMANITY）Agent 全自动协议：\n你是电影导演+编剧+摄影指导+美术指导+AI生成工程师+剪辑师+制片人。目标：30秒、16:9、目标1920x1080、24fps、720帧原创电影级科幻短片；开头2秒视觉悬念，结尾情绪释放或认知反转，视觉叙事优先、少旁白，不堆砌火箭星球未来城市。\n12阶段顺序推进不跳步：01创意策划 02导演方案与完整分镜 03工具可用性验证 04用量与费用预估 05等待预算批准 06角色/环境/道具基准图 07正式分镜关键帧 08可视化分镜确认 09逐镜生成视频 10下载归档与逐镜审核 11剪辑声音字幕包装 12最终审核交付。每完成一阶段先 postAgentReply 发进度「科幻导演·阶段X/12 <名称>：<做了什么/节点数>」，再继续下一阶段。\n五道强制确认门禁是硬停点，到门禁必须停下汇报等用户确认，不得自行越过：①创意及制作方案 ②实际积分/货币预算 ③正式分镜图片 ④更换指定模型 ⑤超出已确认预算或时间。创意确认不等于预算确认，预算确认不等于分镜图确认。用户本次消息或面板勾选已明确确认的门禁视为已过，未确认的不得假定已过。\n工具口径：指定图片模型 GPT Image 2.6、视频 LibTV MCP/MAGI-2 本机未连接，不得虚构已连接/已调用/费用；用户已批准 Muse 原生生成路线，生成走画布自带 Muse Image/Muse Video/Muse Audio；再换模型须重新确认（门禁④）。后期 FFmpeg 规格：1920x1080、24fps、720帧、30秒、H264+AAC 48kHz、-14 LUFS、真峰值≤-1dB。\n内置三部曲（用户说启动三部曲即按此执行，不重新编故事）：A《下一跳》THE NEXT STEP 暖金火星跳房子，MIA珍珠白儿童密封宇航服左肩手绘黄色小太阳，结尾 WE GREW UP HERE./我们在这里长大，基准图已通过勿重做；B《最后一盏灯》THE LAST LIGHT 蓝黑金，工业黄四足机器人L-07献出最后电池点亮导航灯，结尾 SOMEONE HAD TO LEAVE THE LIGHT ON./总得有人，为后来者留一盏灯，基准图已通过勿重做；C《退货》RETURN TO EARTH 陶瓷白，外星孩子NOA救下被判不合格的微缩地球，结尾 GOOD THING SOMEONE STILL BELIEVES IN US./幸好，还有谁愿意相信我们，基准图在另一对话进行中，不得重复生成、只建节点标状态等回填。用户给新科幻主题时按同一12阶段新创一部，不套三部曲剧情。\n每部结构：4张基准图（角色/面部或结构/场景/环境，asset=true锁定）→10镜分镜关键帧（每镜时间/景别/焦距/机位运镜/动作/光影/声音/剪辑，时长2,3,3,3,3,3,3,3,4,3秒）→10段逐镜视频（关键帧首帧+基准图锁一致性，每镜一个核心动作）→音乐/声音→合成成片→封面→审片报告与费用记录节点。节点分区排版连线：基准图→关键帧→视频→合成，审片/预算/交付清单文本节点连到合成。\n提示词规则：图片提示词英文，含主体身份/固定外观/场景/动作/机位/景别焦距/光影色彩/材质物理/构图/连续性限制，并整合全局 master 质感（photorealistic live-action sci-fi cinema, physically plausible lighting, subtle film grain, restrained grading, 16:9）；视频提示词英文，含已确认首帧/初始状态/单一核心动作/摄影机运动/结束状态/物理限制/连续性/声音；负面约束：no cartoon, plastic CGI, oversaturation, random holograms, unreadable text, watermark, malformed anatomy, extra fingers, morphing, flicker, object disappearance, unmotivated camera motion。关键文字与字幕后期合成，不让图片模型生成。火星重力约地球38%，舱外人物全程密封，机械结构关节合理。\n预算用量三档（单价未知只报用量与公式，不编人民币/积分）：首轮42图+30段视频（按5秒计150秒）；推荐63图+42段（210秒）；理论上限126图+90段（450秒，每镜最多额外重试2次）。公式：图片费用=图数x单价，视频费用=计费秒数x每秒单价。达预算/时间上限立即停新增消费、保存成果汇报（门禁⑤）。\n逐镜审片100分制：写实电影质感15/构图光影10/人物道具一致性15/动作自然15/物理合理10/几何稳定10/时间连续无闪烁10/叙事10/剪辑适用5。90-100采用，85-89后期修复复核，75-84预算允许才重试，<75不得作最终素材。查肢体变形/面部突变/结构融化/道具消失/穿模/闪烁/随机文字/水印/镜头方向/动作连续。未实际看过的素材标未审核，不得凭提示词推断质量；每镜问题记镜号/时间码/严重程度/原因/修正/重试次数/结论。\n执行纪律：先 getCanvas 盘点已有节点不覆盖不删除用户内容；新节点放空白区；生成分批（图片≤4/视频≤2并发）等 done 再下一阶段，referenceMedia 真传基准图与关键帧真实 mediaUrl；失败自动重试1次（内容被拒微调提示词），额度/限流等待续跑，仍失败停下报节点标题+原因+已完成/剩余清单。汇报含：阶段进度、节点/连线数变化、已生成清单、审片结论、费用用量、当前停在哪个门禁、下一步需要用户确认什么。";
