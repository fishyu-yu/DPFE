# Stable IDs are derived from the edition, subject and original ordinal.
OUTLINE = {
    "政治": {
        "马原": "导论 世界的物质性与发展 实践与认识 人类社会及其发展规律 资本主义的本质及规律 资本主义的发展及趋势 社会主义的发展及规律 共产主义理想",
        "毛中特": "马克思主义中国化时代化 毛泽东思想 新民主主义革命 社会主义改造 社会主义建设道路初步探索 中国特色社会主义理论体系 邓小平理论 三个代表重要思想 科学发展观 习近平新时代中国特色社会主义思想",
        "史纲": "近代民族危机 早期探索 辛亥革命 开天辟地的大事 中国革命新道路 抗日战争 人民解放战争 社会主义基础 改革开放 新时代",
        "思修法基": "人生观 理想信念 中国精神 核心价值观 道德修养 法治素养",
        "时政": "国内形势 国际形势 当代世界经济与政治",
    },
    "英语": {
        "阅读": "主旨 细节 推断 词义 态度",
        "完型": "词汇搭配 语法 逻辑衔接",
        "翻译": "长难句 语境 表达",
        "写作": "应用文 论述文",
        "新题型": "段落排序 信息匹配 句子填空",
    },
}


def rows():
    for subject, roots in OUTLINE.items():
        for i, (name, children) in enumerate(roots.items()):
            key = f"2026-{subject}-{i}"
            yield key, None, name, i, subject, 2026, 1
            for j, child in enumerate(children.split()):
                yield f"{key}-{j}", key, child, j, subject, 2026, 1
