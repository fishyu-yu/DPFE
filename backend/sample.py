from .questions import Question


def samples():
    banks = []

    def course(key, name, desc, rows):
        qs = []
        for i, (chapter, stem, options, answer, detail, trap, *kind) in enumerate(rows):
            qs.append(
                Question(
                    id=f"{key}-{i}",
                    kind=kind[0] if kind else "单选题",
                    stem=stem,
                    chapter=chapter,
                    level="进阶" if i % 3 == 2 else "基础",
                    options=options.split("|") if options else [],
                    answer=answer,
                    explanation=detail,
                    pitfall=trap,
                ).model_dump()
            )
        banks.append(dict(id=key, name=name, description=desc, questions=qs))

    course(
        "math",
        "高等数学",
        "函数极限、微分与积分",
        [
            (
                "函数的极限",
                r"当 $x$ 趋近于 0 时，下列哪个函数是 $x$ 的等价无穷小？",
                r"$\sin x$|$1-\cos x$|$x^2$|$\cos x$",
                "A",
                r"等价无穷小的比值趋于 1。由重要极限 $\lim_{x\to0}\frac{\sin x}{x}=1$，所以 $\sin x\sim x$。",
                r"$1-\cos x\sim x^2/2$，比 $x$ 高一阶。",
            ),
            (
                "函数的极限",
                r"求下列极限的值。$$\lim_{x\to0}\frac{e^{2x}-1}{x}$$",
                "0|1|2|不存在",
                "C",
                r"令 $t=2x$，原式等于 $2\lim_{t\to0}\frac{e^t-1}{t}=2$。",
                "换元时别漏掉系数 2。",
            ),
            (
                "连续性",
                "函数在某点可导，则它在该点一定连续。",
                "",
                "正确",
                "可导意味着函数增量可表示为线性主部与高阶无穷小之和，因而增量趋于 0。",
                "连续不一定可导，例如绝对值函数在零点。",
                "判断题",
            ),
            (
                "导数与微分",
                r"设 $f(x)=x^2\ln x$，则 $f\prime(1)$ 等于多少？",
                "0|1|2|3",
                "B",
                r"用乘积法则得 $f\prime(x)=2x\ln x+x$，代入 1 得 1。",
                "不要漏掉第二项。",
            ),
            (
                "导数与微分",
                r"下列哪些函数在 $x=0$ 处可导？",
                r"$|x|$|$x^2$|$\sin x$|$\sqrt{|x|}$",
                "BC",
                "多项式与正弦函数处处可导，另外两项在原点不存在有限且相同的左右导数。",
                "函数有定义不代表可导。",
                "多选题",
            ),
            (
                "导数与微分",
                r"求复合函数在 $x=0$ 处的导数。$$f(x)=\ln(1+3x)$$",
                r"$0$|$1$|$3$|$\frac13$",
                "C",
                r"利用链式法则，$f\prime(x)=\frac{3}{1+3x}$，代入 $x=0$ 得 3。",
                "对外层求导后，还要乘以内层导数。",
            ),
            (
                "定积分",
                r"计算定积分，填入数值。$$\int_0^2 3x^2\,dx$$",
                "",
                "8",
                r"原函数为 $x^3$，代入上下限得 $2^3-0^3=8$。",
                "定积分计算后不加积分常数。",
                "填空题",
            ),
            (
                "定积分",
                r"计算 $\int_0^\pi x\sin x\,dx$。",
                "",
                r"$\pi$",
                r"分部积分：$[-x\cos x]_0^\pi+\int_0^\pi\cos x\,dx=\pi$。",
                "注意正弦的原函数有负号。",
                "计算题",
            ),
            (
                "微分应用",
                "一块长方形场地的周长为 40 米。怎样设置长宽才能使面积最大？",
                "",
                "长宽各 10 米，最大面积为 100 平方米。",
                r"设长为 $x$，面积 $x(20-x)=100-(x-10)^2$。",
                "周长需要先除以二。",
                "应用题",
            ),
            (
                "函数的极限",
                r"若数列 $a_n$ 收敛，则它一定有界。",
                "",
                "正确",
                "取误差为 1，充分靠后的项位于极限附近，剩余有限项也有界。",
                "有界不能反推收敛。",
                "判断题",
            ),
            (
                "不定积分",
                r"$\int \cos x\,dx$ 的结果为？",
                r"$\sin x+C$|$-\sin x+C$|$\cos x+C$|$-\cos x+C$",
                "A",
                "对正弦求导得到余弦。",
                "不定积分要加任意常数。",
            ),
            (
                "积分应用",
                r"求 $y=x$ 与 $y=x^2$ 所围图形的面积。",
                "",
                r"$1/6$",
                r"交点的横坐标为 0、1。面积为 $\int_0^1 (x-x^2)dx=1/6$。",
                "先判断哪条曲线在上方。",
                "计算题",
            ),
        ],
    )
    course(
        "ds",
        "数据结构",
        "线性表、栈与队列、树和排序",
        [
            (
                "线性表",
                "顺序表按下标访问某个元素的时间复杂度是？",
                r"$O(1)$|$O(n)$|$O(\log n)$|$O(n^2)$",
                "A",
                "通过首地址和元素大小可以直接定位。",
                "按值查找与按下标访问不同。",
            ),
            (
                "栈与队列",
                "元素 1、2、3 依次入栈，允许入栈与出栈交替进行。下列哪个序列不可能出现？",
                "2, 1, 3|3, 1, 2|3, 2, 1|1, 3, 2",
                "B",
                "若 3 最先出栈，则 1 和 2 都已入栈，下一项只能是 2。",
                "栈顶才能出栈。",
            ),
            (
                "栈与队列",
                "广度优先遍历通常用什么保存待访问的顶点？",
                "栈|队列|堆|散列表",
                "B",
                "队列先进先出，保证逐层展开。",
                "深度优先遍历通常使用栈。",
            ),
            (
                "二叉树",
                "一棵有 20 个结点的树有多少条边？",
                "",
                "19",
                "除根结点外，每个结点都与一个父结点相连。",
                "不要把结点数当成边数。",
                "填空题",
            ),
            (
                "排序",
                "哪些排序算法在通常实现下是稳定的？",
                "插入排序|快速排序|归并排序|堆排序",
                "AC",
                "直接插入排序与归并排序可以保持等值元素的相对位置。",
                "稳定不等于时间复杂度固定。",
                "多选题",
            ),
            (
                "排序",
                "请用 Python 实现一个函数，判断列表是否按非递减顺序排列。",
                "",
                "```python\ndef ordered(a):\n    return all(x <= y for x, y in zip(a, a[1:]))\n```",
                "依次检查所有相邻元素即可。",
                "允许相邻元素相等。",
                "编程题",
            ),
            (
                "查找",
                "简述二分查找需要的条件。",
                "",
                "序列有序，并能高效地按下标访问中间元素。",
                "有序性用于排除一半候选。随机访问保证查找效率。",
                "链表不能高效按下标定位。",
                "简答题",
            ),
            (
                "线性表",
                "讨论数组和链表在频繁插入、随机查询场景中的取舍。",
                "",
                "随机访问优先选数组；已知插入位置且频繁插入时，链表可减少移动开销。",
                "从存储连续性、访问成本、插入位置和额外空间四方面分析。",
                "不能忽略定位插入位置的开销。",
                "论述题",
            ),
        ],
    )
    course(
        "eng",
        "大学英语",
        "核心词汇与语法辨析",
        [
            (
                "核心词汇",
                "The scientist’s discovery had a significant ___ on modern medicine.",
                "impact|aspect|access|effort",
                "A",
                "固定搭配：have an impact on，意为对……产生影响。",
                "access 通常搭配 to。",
            ),
            (
                "时态与语态",
                "By the time we arrived, the meeting ___.",
                "starts|has started|had started|will start",
                "C",
                "会议开始在到达之前，即过去的过去，用过去完成时。",
                "注意 arrived 是过去时。",
            ),
            (
                "定语从句",
                "This is the village ___ I spent my childhood.",
                "which|where|who|what",
                "B",
                "从句缺地点状语，用 where，等于 in which。",
                "先看从句缺什么成分。",
            ),
            (
                "核心词汇",
                "填入 improve 的名词形式：There is still room for ___.",
                "",
                "improvement",
                "room for improvement 表示提升空间。",
                "注意词尾保留 e。",
                "填空题",
            ),
            (
                "虚拟语气",
                "If I ___ you, I would take a break.",
                "am|was being|were|will be",
                "C",
                "与现在事实相反的虚拟条件句常用 were。",
                "不要在 if 从句中用 will。",
            ),
            (
                "主谓一致",
                "Neither of the answers is correct. 这句话的主谓一致是否正确？",
                "",
                "正确",
                "正式语体中 neither of 常接单数谓语。",
                "不要被 answers 的复数形式干扰。",
                "判断题",
            ),
        ],
    )
    return banks


def official_sample():
    materials = {
        "desk": "Our repair desk opens at nine. Mina brings two lamps at ten. At noon she picks up one and leaves the other overnight.",
        "garden": "The roof garden has six pots. Four hold mint. The other two are empty. Each Friday, Bo waters only the pots with mint.",
    }
    questions = []

    def add(key, stem, choices, answer, explanation, group=""):
        questions.append(
            Question(
                id=key,
                chapter="英语阅读示例" if group else "英语基础示例",
                subject="英语",
                kind="判断题"
                if not choices
                else "多选题"
                if len(answer) > 1
                else "单选题",
                options=choices.split("|") if choices else [],
                stem=stem,
                answer=answer,
                explanation=explanation,
                material=materials.get(group, ""),
                groupId=group,
                groupSource="DPFE 自编示例" if group else "",
            ).model_dump()
        )

    add(
        "bell",
        "The little bell ___ twice every morning.",
        "ring|rings|ringing",
        "B",
        "主语是第三人称单数，描述每天的习惯。",
    )
    add(
        "cards",
        "We painted three ___ for the club.",
        "card|cards|a card",
        "B",
        "three 后接复数名词。",
    )
    add(
        "time",
        "哪些词可以表示星期？",
        "Tuesday|April|Friday|noon",
        "AC",
        "Tuesday 和 Friday 分别指星期二和星期五。",
    )
    add(
        "colors",
        "选出表示颜色的词。",
        "soft|green|slow|red",
        "BD",
        "green 和 red 是颜色词。",
    )
    add(
        "keys",
        "Two keys are missing. 这句话描述了两把钥匙。",
        "",
        "A",
        "two 表示数量二。",
    )
    add(
        "late",
        "We left before lunch. 表示午饭后才离开。",
        "",
        "B",
        "before 表示在……之前。",
    )
    add(
        "opening",
        "修理台几点开放？",
        "九点|十点|十二点",
        "A",
        "opens at nine 指九点开放。",
        "desk",
    )
    add(
        "lamp",
        "米娜中午带走了两盏灯。",
        "",
        "B",
        "她只取走一盏，另一盏留到第二天。",
        "desk",
    )
    add(
        "pots",
        "哪两项符合花园的情况？",
        "有六个盆|有两个空盆|每盆都有薄荷",
        "AB",
        "共六盆，其中四盆有薄荷。",
        "garden",
    )
    add(
        "watering",
        "每周五要浇几个盆？",
        "六个|两个|四个",
        "C",
        "只浇种了薄荷的四个盆。",
        "garden",
    )
    return dict(
        id="pack-example-source",
        name="英语小练习 · 自编示例",
        description="DPFE 自编示例，含基础词句与两组短文阅读。",
        questions=questions,
    )
