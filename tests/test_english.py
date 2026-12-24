import unittest
from threading import Lock

from backend.import_document import Document, split_for_ai
from backend.questions import parse


class EnglishTests(unittest.TestCase):
    def test_word_numbering_and_passage_boundaries(self):
        paper = """Part Ⅰ Writing (15 points)
Directions: Write a letter in 100 words.
• Tell us about your city
Part II Vocabulary & Structure
Section A Multiple Choice
1. We ____ early.
leave  B. leaves C. left D.leaving
She ____ home.
A. goes B. go C. going D.gone
Section B Grammatical Cloze
We ___3. ___ (start) our trip and __4.__ (go) west.
Part III Reading Comprehension
Directions: Pick an answer.
Passage 1
The sun rises in the east.
Where does it rise?
A. East
B. West
What rises?
Sun B. Moon
Passage 2
Rain fell at noon.
When did it rain?
A. Morning B. Noon
Part IV Translation
Section A
Good morning!
早上好！
B. 晚安！
C. 再见！
Section B
9. 谢谢。
A. Thank you. B. Bye. C. Hello.
-----------------------
命题人："""
        doc = Document("exam.txt", None)
        doc.read(paper.encode(), Lock())
        rows = doc.rows
        self.assertEqual(len(rows), 10)
        self.assertEqual(rows[0]["kind"], "论述题")
        self.assertIn("100 words", rows[0]["directions"])
        self.assertNotIn("100 words", rows[0]["stem"])
        self.assertIn("Tell us", rows[0]["stem"])
        for q in rows[5:8]:
            self.assertIn("Pick an answer", q["directions"])
            self.assertNotIn("Directions", q["material"])
            self.assertNotIn("Directions", q["stem"])
        self.assertEqual(rows[1]["options"], ["leave", "leaves", "left", "leaving"])
        self.assertEqual(rows[3]["stem"], "第 3 空")
        self.assertEqual(rows[4]["kind"], "填空题")
        self.assertIn("(start)", rows[4]["material"])
        self.assertEqual(rows[5]["material"], rows[6]["material"])
        self.assertIn("sun rises", rows[5]["material"])
        self.assertNotIn("sun rises", rows[7]["material"])
        self.assertIn("Rain fell", rows[7]["material"])
        self.assertEqual(rows[8]["options"][0], "早上好！")
        self.assertEqual(len(rows[9]["options"]), 3)
        self.assertTrue(all(q["source"] == "待补充" for q in rows))

    def test_cloze_and_key(self):
        rows = parse("""Cloze Test
They __1__ here (2) years ago.
1. A. came B. come
2.
A. two
B. too
Translation
3. 将这句话翻译成英语。
Answer Key:
1.A 2.A 3.Translate this sentence into English.""")
        self.assertEqual(
            [q["answer"] for q in rows],
            ["A", "A", "Translate this sentence into English."],
        )
        self.assertEqual(rows[1]["options"], ["two", "too"])
        self.assertEqual(rows[2]["kind"], "简答题")

    def test_listening(self):
        rows = parse("""第一部分 听力理解
听力原文：We leave at five.
1. When do we leave?
A. Four B. Five
Answer: B
2. We leave at ___.
答案：five""")
        self.assertEqual([q["answer"] for q in rows], ["B", "five"])
        for q in rows:
            self.assertEqual(q["material"], "We leave at five.")
            self.assertNotIn("We leave at five.", q["stem"])
        self.assertEqual(parse("Listening\n1. A. Yes B. No")[0]["material"], "")

    def test_choice_bank_and_repeated_number(self):
        rows = parse("""七选五
First __1__ and then __2__.
A. go
B. run
C. stop
Translation
1. 你好
参考答案：1.A 2.B""")
        self.assertEqual(rows[1]["options"], ["go", "run", "stop"])
        self.assertEqual([q["answer"] for q in rows], ["", "B", ""])

    def test_ai_chunks_preserve_passage(self):
        text = (
            "Part I Reading Comprehension\nPassage A\n"
            + "hello " * 2100
            + "\n1. Why?\nA. Yes B. No\nPart II Translation\n2. Hi"
        )
        chunks = split_for_ai(text)
        self.assertEqual(len(chunks), 2)
        self.assertIn("Why?", chunks[0])
        self.assertIn("Passage A", chunks[0])

    def test_lettered_readings_are_distinct_even_for_short_text(self):
        rows = parse("""一、阅读理解
阅读下列短文，选出最佳答案。
（A）
Jo ran.
1. Who ran?
[A] Jo [B] Lee
2. What did Jo do?
A. Run B. Swim
B
Jo swam.
3. Who swam?
A. Jo B. Lee
4. Did Jo run?
A. Yes B. No
Answer Key
1.A 2.A 3.A 4.B""")
        self.assertEqual(
            [q["material"] for q in rows], ["Jo ran."] * 2 + ["Jo swam."] * 2
        )
        self.assertEqual([q["answer"] for q in rows], ["A", "A", "A", "B"])
        self.assertEqual([q["groupOrder"] for q in rows], [1, 2, 1, 2])
        first, second = rows[0]["groupId"], rows[2]["groupId"]
        self.assertTrue(first and second and first != second)
        self.assertEqual([q["groupId"] for q in rows], [first] * 2 + [second] * 2)
        self.assertTrue(all("最佳答案" in q["directions"] for q in rows))

    def test_reading_instructions_without_section_heading(self):
        rows = parse("""Questions 21 to 22 are based on the following passage.
A. Green visited Beijing.
21. Who visited Beijing?
22. What city did Green visit?
Questions 23 to 24 are based on the following passage.
It was cold.
23. How was the weather?
24. Was it hot?""")
        self.assertEqual(
            [q["material"] for q in rows],
            ["A. Green visited Beijing."] * 2 + ["It was cold."] * 2,
        )
        self.assertEqual([q["groupOrder"] for q in rows], [1, 2, 1, 2])
