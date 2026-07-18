export type ParameterTip = {
  title: string;
  summary: string;
  bigger: string;
  smaller: string;
  vocal: string;
};

type TipBody = Omit<ParameterTip, "title">;

const body = (summary: string, bigger: string, smaller: string, vocal: string): TipBody => ({ summary, bigger, smaller, vocal });

const withTitle = (label: string, tip: TipBody): ParameterTip => ({
  title: label.split("·")[0].trim(),
  ...tip,
});

const matches = (label: string, pattern: RegExp) => pattern.test(label);

/**
 * 面向歌手的参数教学文案。
 *
 * 同名参数必须结合处理器判断：Gate、De-Esser、Compressor 的 Threshold、
 * Attack、Release 含义和听感方向并不相同，不能用一条模糊文案覆盖。
 */
export function getParameterTip(module: string, label: string): ParameterTip {
  let tip: TipBody | undefined;

  if (module === "trim") {
    if (matches(label, /循环开关/)) tip = body("是否在起点与终点之间重复试听", "开启：播放到循环终点后回到循环起点", "关闭：正常向后播放，但保留已选起点和终点", "反复比较一个字句时开启，调完后关闭检查整句衔接。");
    else if (matches(label, /裁剪起点/)) tip = body("成品保留的开始位置", "起点后移，剪掉更多开头", "起点前移，保留更多开头", "留住辅音字头和自然吸气，不要齐着第一个字剪。");
    else if (matches(label, /裁剪终点/)) tip = body("成品保留的结束位置", "终点后移，保留更多尾音", "终点前移，剪掉更多结尾", "听到尾音、呼吸或混响自然落完再剪。");
    else if (matches(label, /循环起点/)) tip = body("循环试听的开始位置", "起点后移，循环片段变短", "起点前移，循环片段变长", "放在问题字句之前，留一点进入时间。");
    else if (matches(label, /循环终点/)) tip = body("循环试听的结束位置", "终点后移，循环片段变长", "终点前移，循环片段变短", "包住字句尾音，避免循环点切在音节中间。");
    else if (matches(label, /波形缩放/)) tip = body("波形的时间显示比例", "放大细节，定位更精确", "显示更长时间，方便看全局", "只改变显示，不改变声音；剪字头和尾音时再放大。");
  }

  if (module === "gate") {
    if (matches(label, /快速开关|噪声门/)) tip = body("噪声门与向下扩展处理的总开关", "开启：低于门限的底噪按设置衰减", "关闭：完整保留底噪、呼吸与尾音", "先确认弱字和尾音没有被切掉，再判断降噪是否值得保留。");
    else if (matches(label, /Threshold|门限/)) tip = body("噪声门开始打开的电平位置", "开门要求更高：安静处更干净，也更容易切掉弱字", "更容易开门：弱字更完整，底噪也更容易进来", "放在底噪上方约 3–10 dB，确保最轻的字也能开门。");
    else if (matches(label, /Range|最大衰减/)) tip = body("关门时最多衰减多少", "关门后更安静，切换感也更明显", "保留更多房间声，听感更连续", "人声先试 10–30 dB；只有确实要静音时才用大范围。");
    else if (matches(label, /Ratio|扩展比/)) tip = body("低于门限后向下衰减的强度", "弱声下降更快；∞:1 接近硬噪声门", "扩展更柔和，呼吸和尾音更自然", "人声常用 2:1–6:1；∞:1 只适合需要彻底断开的空白。");
    else if (matches(label, /Attack|攻击/)) tip = body("信号越过门限后的开门速度", "开门更慢，字头更软，也可能被吃掉", "开门更快，辅音更完整，也可能带入突发噪声", "先试 1–10 ms，以不丢 t、k、p 等字头为准。");
    else if (matches(label, /Hold|保持/)) tip = body("开门后最少保持打开的时间", "尾音更完整，底噪也多留一会", "更快进入关门，也更容易在字间抖动", "先试 50–150 ms，让短暂音量下降不会立即关门。");
    else if (matches(label, /Release|释放/)) tip = body("保持结束后的关门速度", "关门更慢，尾音自然，底噪保留更久", "关门更快、更干净，也可能断尾", "常从 100–300 ms 起听，让关门跟着句子收尾。");
  }

  if (module === "deesser") {
    if (matches(label, /Triple De-Esser|三段去齿音/)) tip = body("chi、si、air 三段去齿音的总开关", "开启：三段检测器只在各自齿音冒尖时动态衰减", "关闭：完整旁通去齿音，保留原始高频", "目标是辅音顺耳但仍清楚；不要把空气感整体压暗。");
    else if (matches(label, /^chi 4\.5k/)) tip = body("控制 4.5 kHz 附近的 chi 齿音检测段", "开启：处理 ch、j 等偏低的尖锐辅音", "关闭：该频段不做动态衰减", "只有 chi 类辅音刺耳时才开启，普通清晰度应保留。");
    else if (matches(label, /^si 7\.5k/)) tip = body("控制 7.5 kHz 附近的 si 齿音检测段", "开启：处理 s、sh 等偏高的尖锐辅音", "关闭：该频段不做动态衰减", "只有 si 类齿音冒尖时才开启，别把空气感一起拿掉。");
    else if (matches(label, /^air 10\.5k/)) tip = body("控制 10.5 kHz 附近的喷气和极高齿音", "开启：轻收最上方过亮、喷麦般的气声", "关闭：完整保留空气感和亮度", "默认只做 2–3 dB 轻衰减；听不刺就不要加重。");
    else if (matches(label, /chi.*中心频率|chi.*Frequency/i)) tip = body("chi 齿音检测器最敏感的频率", "检测位置移向更高的尖锐辅音", "检测位置移向更低的 ch 类刺耳声", "先在 3.5–5.5 kHz 找 ch 的刺耳点。");
    else if (matches(label, /si.*中心频率|si.*Frequency/i)) tip = body("si 齿音检测器最敏感的频率", "检测位置移向更高的 s 和空气声", "检测位置移向更低的尖锐辅音", "先在 6–9 kHz 找 s 的刺耳点。");
    else if (matches(label, /air.*中心频率|air.*Frequency/i)) tip = body("air 检测器最敏感的极高频位置", "移向更高的喷气和空气声", "移向更低的高频齿音", "通常在 9–12 kHz 轻收，不要破坏通透感。");
    else if (matches(label, /中心频率|Frequency/)) tip = body("齿音检测器最敏感的频率", "检测位置移向更高频", "检测位置移向更低频", "chi 先找 3.5–5.5 kHz，si 先找 6–9 kHz。");
    else if (matches(label, /带宽|\bQ\b/)) tip = body("齿音检测的频带宽窄", "Q 更大：检测更窄，定位更精准", "Q 更小：检测更宽，处理更平滑，也更影响亮度", "先用 Q 1.5–3；只有齿音很集中时再收窄。");
    else if (matches(label, /Threshold|门限/)) tip = body("去齿音开始工作的检测电平", "门限更靠近 0 dB，只压最强齿音", "门限更低，触发更频繁，也更容易变暗或大舌头", "边听边下调，让普通字不动，只有刺耳齿音触发。");
    else if (matches(label, /Ratio|触发比/)) tip = body("齿音超过门限后的衰减斜率", "超出部分压得更快，齿音控制更强", "衰减更柔和，保留更多自然感", "先试 2:1–6:1，再用最大衰减限制处理上限。");
    else if (matches(label, /Range|最大衰减/)) tip = body("每个齿音最多被压低多少", "齿音可压得更深，也更容易大舌头", "保留更多清晰度，强齿音可能仍突出", "多数人声先用 3–6 dB，严重齿音再逐步加深。");
    else if (matches(label, /Attack|攻击/)) tip = body("齿音出现后的压低速度", "出手更慢，字头自然，也可能漏掉短促齿音", "出手更快，更能抓尖刺，也更容易发音不清", "常用 1–5 ms，以齿音变顺、辅音仍清楚为准。");
    else if (matches(label, /Release|释放/)) tip = body("齿音结束后恢复亮度的速度", "恢复更慢、更平滑，后续元音可能变暗", "恢复更快，亮度回来更快，也可能抽动", "常用 50–120 ms，让齿音过后亮度自然回来。");
  }

  if (module === "eq") {
    if (matches(label, /快速开关|参数均衡器/)) tip = body("整套人声 EQ 的总开关", "开启：低切、搁架和钟型段按当前设置共同处理", "关闭：旁通全部 EQ，保留原始音色", "开关对比时保持音量接近，判断清晰度是否真的改善。");
    else if (matches(label, /低切\s*·|High-Pass Filter/)) tip = body("低切滤波器的处理开关", "开启：切掉截止频率以下的震动和多余低频", "关闭：保留完整低频", "有空调震动、脚步或喷麦时开启；不要为了干净把人声切薄。");
    else if (matches(label, /高切\s*·|Low-Pass Filter/)) tip = body("高切滤波器的处理开关", "开启：切掉截止频率以上的高频", "关闭：保留完整亮度和空气感", "主人声通常关闭；只有高频噪声明确时再开启。");
    else if (matches(label, /低频搁架\s*·/)) tip = body("低频搁架 EQ 的处理开关", "开启：按频率和增益改变低频厚度", "关闭：低频搁架不参与处理", "需要增减胸腔厚度时开启，先控制在 ±1–3 dB。");
    else if (matches(label, /高频搁架\s*·/)) tip = body("高频搁架 EQ 的处理开关", "开启：按频率和增益改变亮度与空气感", "关闭：高频搁架不参与处理", "加亮前先确认齿音已控制，通常只需 ±1–2 dB。");
    else if (matches(label, /钟型段/)) tip = body("当前钟型 EQ 频段的处理开关", "开启：该段按 F、Q、G 参与均衡", "关闭：旁通该段，不改变声音", "每一段都要有明确用途；找不到问题就先关闭。");
    else if (matches(label, /搁架节点/)) tip = body("图上同时控制搁架的频率与增益", "向右移频率升高；向上增加低频或高频", "向左移频率降低；向下减少低频或高频", "先定位转折频率，再做小幅增减，避免大范围改变音色。");
    else if (matches(label, /EQ 节点/)) tip = body("图上同时控制钟型 EQ 的中心频率与增益", "向右移频率升高；向上提升该频段", "向左移频率降低；向下衰减该频段", "先左右找准位置，再上下做 ±1–3 dB 调整；Q 在下方单独控制。");
    else if (matches(label, /低切频率|Low Cut Frequency/)) tip = body("低频从哪里开始被切掉", "切掉更多低频，更干净，也更容易变薄", "保留更多胸腔和低频厚度", "男声常从 60–100 Hz、女声常从 80–120 Hz 开始听。");
    else if (matches(label, /高切频率|High Cut Frequency/)) tip = body("高频从哪里开始被切掉", "截止点更高，保留更多亮度和空气感", "截止点更低，声音更暗，高频噪声也更少", "主人声通常放得很高或关闭；只在高频噪声明显时下调。");
    else if (matches(label, /低切斜率/)) tip = body("低切过渡的陡峭程度", "切频更陡，低频清理更彻底，边界也更明显", "过渡更缓，低频收得更自然", "12–24 dB/oct 通常够用；严重震动或喷麦再加陡。");
    else if (matches(label, /高切斜率/)) tip = body("高切过渡的陡峭程度", "切频更陡，高频收得更彻底，边界也更明显", "过渡更缓，亮度衰减更自然", "12 dB/oct 最自然；明确去带宽外噪声时再加陡。");
    else if (matches(label, /低频搁架频率/)) tip = body("低频搁架的转折位置", "影响范围向上延伸，连低中频也会改变", "影响集中到更低的低频", "改胸腔厚度常在 100–250 Hz 附近听，先小幅调整。");
    else if (matches(label, /高频搁架频率/)) tip = body("高频搁架的转折位置", "影响集中到更高的空气频段", "影响向下扩展，存在感和亮度也会改变", "提空气感常在 8–12 kHz；改明亮度可再向下找。");
    else if (matches(label, /低频搁架增益/)) tip = body("低频搁架的增减量", "低频和厚度增加，也更容易浑浊", "低频减少，更清爽，也可能变薄", "先用 ±1–3 dB；能用低切解决的震动，不要用搁架硬压。");
    else if (matches(label, /高频搁架增益/)) tip = body("高频搁架的增减量", "亮度和空气感增加，齿音与底噪也更明显", "声音更柔和、更暗", "先用 ±1–2 dB；加亮后齿音凸出，应先检查去齿音。");
    else if (matches(label, /频率|Frequency/)) tip = body("钟型 EQ 处理的中心频率", "处理点移向更高频段", "处理点移向更低频段", "先扫频找到明确的问题或音色位置，再决定增减。");
    else if (matches(label, /带宽|\bQ\b/)) tip = body("钟型 EQ 处理的带宽", "Q 更大：范围更窄，适合抓谐振", "Q 更小：范围更宽，音色变化更自然", "修音色常用 Q 0.7–2；窄 Q 主要处理明确谐振。");
    else if (matches(label, /增益|Gain/)) tip = body("钟型 EQ 在中心频率的增减量", "该频段更突出", "该频段更收敛", "人声音色先用 ±1–3 dB；窄带谐振可再精准衰减。");
  }

  if (module === "compressor") {
    if (matches(label, /Compressor|压缩器/)) tip = body("压缩器是否参与人声动态控制", "开启：按门限、比例和时间参数控制强弱起伏", "关闭：保留原始动态，不做压缩", "开关时先匹配听感音量，再判断人声是否更稳、更自然。");
    else if (matches(label, /Threshold|门限/)) tip = body("压缩器开始工作的电平位置", "门限更高，只压较响的峰值", "门限更低，更多字句进入压缩，整体更稳", "边听边下调，让大声字常见压缩约 3–6 dB。");
    else if (matches(label, /Ratio|压缩比/)) tip = body("超过门限后的压缩强度", "超出部分被控得更紧，动态更平", "压缩更轻，力度起伏保留更多", "主唱常从 2:1–4:1 开始；∞:1 已接近限制器。");
    else if (matches(label, /Knee|软拐点/)) tip = body("门限附近的压缩拐点宽度", "拐点更平滑，压缩会提前、渐进介入，听感更均匀", "拐点更硬，到门限附近才明显介入，轮廓更直接", "流行主唱常用 6–18 dB；需要硬朗峰值控制时再调小。");
    else if (matches(label, /Attack|攻击/)) tip = body("超过门限后的压缩启动速度", "启动更慢，字头和冲击感保留更多", "启动更快，峰值更稳，字头也可能变软", "主唱常从 5–20 ms 起听，以不钝化辅音为准。");
    else if (matches(label, /Release|释放/)) tip = body("电平回落后的压缩恢复速度", "恢复更慢、更平滑，也可能压住下一个字", "恢复更快，呼吸感更活，也可能抽动", "常从 60–180 ms 起听，让增益衰减跟着句子回落。");
    else if (matches(label, /Makeup|补偿增益/)) tip = body("压缩之后的输出补偿增益", "压缩后整体更响，也占用更多余量", "输出更小，余量更大", "调到开关压缩时听感音量接近，再判断压缩是否更好。");
    else if (matches(label, /Target RMS|输入目标/)) tip = body("进入处理链前的平均响度目标", "目标更响，输入增益更多，压缩更容易触发", "目标更小，保留更多处理余量", "人声常从 -20 至 -16 dB RMS 开始，先稳定输入再调压缩。");
  }

  if (module === "delay") {
    if (matches(label, /快速开关|数字延迟|组合 FX|Delay \+ Reverb/)) tip = body("BUS 1 延迟加内置混响的总开关", "开启：CH1 发送进入 Delay，再按设置混入内置混响", "关闭：整个 BUS 1 效果链旁通", "先单独听清 Delay，再少量加入混响，避免句尾糊成一团。");
    else if (matches(label, /延迟返回均衡|混响 EQ|返回钟型段|混响钟型段/)) tip = body("当前效果返回 EQ 节点的处理开关", "开启：该 EQ 节点参与整理回声或混响音色", "关闭：返回信号不经过该 EQ 节点", "效果 EQ 优先做减法：清低频、收高频，再处理明确共振。");
    else if (matches(label, /Delay 返回 EQ 节点/)) tip = body("图上同时控制 Delay 返回 EQ 的频率与增益", "向右移频率升高；向上提升该返回频段", "向左移频率降低；向下衰减该返回频段", "优先向下清理浑浊或刺耳频段，让回声退到干声后面。");
    else if (matches(label, /发送量.*CH1/)) tip = body("主唱干声送入 BUS 1 Delay 的比例", "进入 Delay 的人声更多，回声更明显", "回声更少，主唱更靠前", "先从 5%–15% 开始，主要用发送量控制延迟深浅。");
    else if (matches(label, /返回推子|BUS 1.*Stereo/)) tip = body("BUS 1 Delay 返回主输出的电平", "整条 Delay 效果更响", "整条 Delay 效果更小", "专业路由通常保持 0 dB，用 CH1 发送量调延迟多少。");
    else if (matches(label, /Delay Mode|延迟模式/)) tip = body("回声在左右声道中的路由方式", "Stereo 或 Ping-Pong：声场更宽、左右移动更明显", "Mono：回声集中在中间，更稳、更清楚", "主歌可用 Stereo 增宽；句尾特效用 Ping-Pong；密集编曲用 Mono。");
    else if (matches(label, /Tap Tempo|点击测速/)) tip = body("用连续点击直接测出歌曲 BPM", "点击更快：测得 BPM 更高，回声间隔缩短", "点击更慢：测得 BPM 更低，回声间隔变长", "跟着歌曲稳定拍四下以上，再确认节拍灯是否贴合。");
    else if (matches(label, /Beat Light|节拍灯/)) tip = body("是否显示当前 BPM 的视觉节拍提示", "开启：灯按 BPM 闪烁，只改变显示", "关闭：停止闪灯，不改变 Delay 声音", "对节拍时开启；觉得分心时关闭，延迟时间不会变化。");
    else if (matches(label, /Tempo Sync|节拍同步/)) tip = body("延迟时间是否跟随 BPM 和音符", "开启：回声锁定歌曲节拍", "关闭：用毫秒自由设定回声位置", "有明确节拍时优先开启；增厚或特殊宽度时可关闭。");
    else if (matches(label, /Note|音符/)) tip = body("一次回声所占的节拍音符", "选择更密的 1/8、1/16：回声更快", "选择更长的 1/4：回声更疏", "1/8 和附点 1/8 常适合流行主唱，以不抢下一句为准。");
    else if (matches(label, /Tempo|速度/)) tip = body("节拍同步使用的歌曲速度", "BPM 更快，同一音符的回声间隔更短", "BPM 更慢，回声间隔更长", "设成歌曲实际 BPM；微调回声应换音符或使用自由时间。");
    else if (matches(label, /Manual Delay Time|自由延迟时间/)) tip = body("干声到第一次回声的时间", "回声出现更晚，句尾分离更明显", "回声更靠近干声，更像增厚和加宽", "80–150 ms 可增厚；200–500 ms 更像节奏回声。");
    else if (matches(label, /Feedback|反馈/)) tip = body("每次回声送回 Delay 的比例", "重复次数更多，尾巴更长，也更容易堆积", "重复更少，句尾更干净", "主唱常用 15%–35%；高反馈时要收窄返回 EQ。");
    else if (matches(label, /Stereo Offset|左右时间差/)) tip = body("左右 Delay 时间的偏移差", "右侧更晚，宽度增加，也更容易松散或偏移", "左右时间更接近，声像更稳定", "5%–15% 通常能增宽而不失衡；必须用耳机检查。");
    else if (matches(label, /返回低切/)) tip = body("Delay 返回中低频的截止位置", "切掉更多低频，回声更清楚、不占主唱低频", "保留更多低频，回声更暖，也更容易浑", "Delay 返回常从 150–300 Hz 开始切。");
    else if (matches(label, /返回高切/)) tip = body("Delay 返回中高频的截止位置", "截止点更高，回声更亮、更靠前", "截止点更低，回声更暗、更退后", "人声 Delay 常收在 6–10 kHz，让干声字头最清楚。");
    else if (matches(label, /Reverb Mix|混响混入量/)) tip = body("Delay 回声进入内置混响的比例", "回声更柔、更散，尾巴也更长", "回声更干，边缘更清楚", "从 5%–15% 开始，只要 Delay 不突兀，不要泡进混响里。");
    else if (matches(label, /Reverb Type|混响类型/)) tip = body("Delay 内置混响的反射结构与密度", "Hall：空间更宽、更深，尾巴更明显", "Plate 或 Chamber：反射更密、更贴，回声轮廓更清楚", "组合 FX 默认 Chamber；需要更大情绪空间时再换 Hall。");
    else if (matches(label, /Pre-Delay|预延迟/)) tip = body("Delay 内置混响第一批反射出现的时间", "回声与混响分开，轮廓更清楚", "混响更贴住回声，也更容易糊", "先试 10–40 ms，让 Delay 轮廓仍然清楚。");
    else if (matches(label, /Decay|衰减时间/)) tip = body("Delay 内置混响尾音的衰减时间", "尾音更长，空间更大，也更容易堆积", "尾音更短，Delay 更干净", "组合 FX 常用 0.6–1.8 s，以不压住下一句为准。");
    else if (matches(label, /Size|空间尺寸/)) tip = body("内置混响的整体空间尺度倍率，会联动尾音长度", "空间更大，整体尾音更长、回声更远", "空间更紧，整体尾音更短、回声更贴", "先定 Decay，再在 0.8–1.2 附近用 Size 修正整体长度。");
    else if (matches(label, /Bass Multiplier|低频衰减倍数/)) tip = body("低频混响衰减时间相对中频的倍数", "大于 1×：低频尾音更长、更暖，也更容易浑", "小于 1×：低频更快收住，混响更清晰、更紧", "主唱常从 0.7–1.0× 开始；只在声音偏薄时少量调大。");
    else if (matches(label, /混响低切/)) tip = body("内置混响返回中低频的截止位置", "切掉更多低频，混响更清楚", "保留更多低频，混响更暖，也更容易浑", "常从 150–300 Hz 开始切，以不顶住主唱为准。");
    else if (matches(label, /混响高切/)) tip = body("内置混响返回中高频的截止位置", "截止点更高，混响更亮、更靠前", "截止点更低，混响更暗、更退后", "常收在 6–10 kHz，让干声字头保持最清楚。");
    else if (matches(label, /频率|Frequency/)) tip = body("效果返回 EQ 的中心频率", "处理点移向更高频段", "处理点移向更低频段", "先找浑浊、鼻音或刺耳频段，再小幅衰减。");
    else if (matches(label, /带宽|\bQ\b/)) tip = body("效果返回 EQ 的带宽", "Q 更大：处理更窄、更精准", "Q 更小：处理更宽、更自然", "清理效果音色常用 Q 0.7–2；明确共振再收窄。");
    else if (matches(label, /增益|Gain/)) tip = body("效果返回 EQ 的增减量", "该频段在效果中更突出", "该频段在效果中更收敛", "返回 EQ 优先做 -1 至 -4 dB 的小幅衰减。");
  }

  if (module === "reverb") {
    if (matches(label, /快速开关/)) tip = body("当前短混响或长混响 BUS 的总开关", "开启：CH1 发送进入该混响并返回主输出", "关闭：旁通该混响 BUS，另一条混响不受影响", "分别开关短、长混响，确认厚度与空间各自都有明确作用。");
    else if (matches(label, /混响 EQ|返回钟型段/)) tip = body("当前混响 EQ 节点的处理开关", "开启：该 EQ 节点参与整理混响音色", "关闭：混响返回不经过该 EQ 节点", "混响 EQ 优先清低频和刺耳高频，让干声保持最清楚。");
    else if (matches(label, /混响 EQ 节点/)) tip = body("图上同时控制混响 EQ 的频率与增益", "向右移频率升高；向上提升该混响频段", "向左移频率降低；向下衰减该混响频段", "优先向下清理浑浊、鼻音或刺耳点，不要靠大幅提升找存在感。");
    else if (matches(label, /Reverb Type|混响类型/)) tip = body("当前 BUS 混响的反射结构与密度", "Hall：空间更宽、更深，适合长混响", "Plate 或 Chamber：反射更密、更贴，主唱轮廓更清楚", "短混响优先 Plate/Chamber；长混响优先 Hall，再按歌曲调整。");
    else if (matches(label, /Pre-Delay|预延迟/)) tip = body("干声到第一批混响反射的时间", "干声与混响分开，字头更清楚、人声更靠前", "混响更贴住干声，空间更连续，也更容易糊", "主唱常用 20–60 ms；快歌或字密时可适当增加。");
    else if (matches(label, /Decay|衰减时间/)) tip = body("混响尾音衰减到听不见的时间", "尾音更长，空间和情绪更大，也更容易遮字", "尾音更短，人声更干净、更靠前", "短混响常用 0.8–1.6 s；长混响常用 1.8–3.5 s。");
    else if (matches(label, /Size|空间尺寸/)) tip = body("混响的整体空间尺度倍率，会联动尾音长度", "空间更大，整体尾音更长，人声更远", "空间更紧，整体尾音更短，人声更贴", "先定 Decay，再在 0.8–1.2 附近用 Size 修正整体长度。");
    else if (matches(label, /Bass Multiplier|低频衰减倍数/)) tip = body("低频混响衰减时间相对中频的倍数", "大于 1×：低频尾音更长、更暖，也更容易浑", "小于 1×：低频更快收住，混响更清晰、更紧", "主唱常从 0.7–1.0× 开始；只在声音偏薄时少量调大。");
    else if (matches(label, /发送量.*CH1/)) tip = body("主唱干声送入当前混响 BUS 的比例", "进入混响的人声更多，空间感更深", "混响更少，主唱更靠前", "先从 5%–20% 开始；短混响可略多，长混响更克制。");
    else if (matches(label, /返回推子|Stereo L\/R/)) tip = body("当前混响 BUS 返回主输出的电平", "整条混响效果更响", "整条混响效果更小", "专业路由通常保持 0 dB，用 CH1 发送量调混响深度。");
    else if (matches(label, /返回低切/)) tip = body("混响返回中低频的截止位置", "切掉更多低频，混响更清楚、不占主唱低频", "保留更多低频，混响更暖，也更容易浑", "常从 150–300 Hz 开始切；长混响可以切得更高。");
    else if (matches(label, /返回高切/)) tip = body("混响返回中高频的截止位置", "截止点更高，混响更亮、更靠前", "截止点更低，混响更暗、更退后", "常收在 6–10 kHz，让干声的字头最清楚。");
    else if (matches(label, /频率|Frequency/)) tip = body("混响返回 EQ 的中心频率", "处理点移向更高频段", "处理点移向更低频段", "先找混响里的浑浊、鼻音或刺耳点，再小幅衰减。");
    else if (matches(label, /带宽|\bQ\b/)) tip = body("混响返回 EQ 的带宽", "Q 更大：处理更窄、更精准", "Q 更小：处理更宽、更自然", "清理混响常用 Q 0.7–2；明确共振再收窄。");
    else if (matches(label, /增益|Gain/)) tip = body("混响返回 EQ 的增减量", "该频段在混响中更突出", "该频段在混响中更收敛", "返回 EQ 优先做 -1 至 -4 dB 的小幅衰减。");
  }

  if (module === "limiter") {
    if (matches(label, /Limiter|限制器/)) tip = body("最终输出峰值保护的总开关", "开启：超过上限的峰值会被快速控制", "关闭：不做最终峰值保护，导出更容易超载", "成品导出建议开启；它负责兜底，不应承担大量压缩。");
    else if (matches(label, /Ceiling|输出上限/)) tip = body("限制器允许的最高输出峰值", "上限更接近 0 dBFS，声音可更响，安全余量更少", "上限更低，保留更多峰值余量", "导出成品常用 -1.0 至 -1.5 dBFS，避免编码后超载。");
    else if (matches(label, /Release|释放/)) tip = body("峰值过去后限制衰减的恢复速度", "恢复更慢、更平滑，也可能压住后续字句", "恢复更快，响度回来更快，也更可能泵动或失真", "常用 50–150 ms；连续大声时听是否忽大忽小。");
  }

  if (!tip && matches(label, /启用|噪声门|去齿音|均衡|压缩器|限制器|低切|高切|搁架|钟型段|组合 FX|节拍同步/)) {
    tip = body("控制这个处理节点是否参与声音处理", "开启：当前节点加入处理链", "关闭：旁通当前节点，声音不经过这项处理", "用相近音量反复开关对比；更响不等于更好。");
  }

  if (!tip) {
    tip = body("当前处理节点的具体控制项", "数值增加，按当前参数方向改变", "数值减少，产生相反变化", "先小幅调整并做等响度 A/B，再决定是否保留。");
  }

  return withTitle(label, tip);
}
