import { useRef } from "react";
import { EditorProvider as TiptapEditorProvider } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useHome, change } from "./store";
import { Button } from "./common";

// Kibo EditorProvider, reduced to plain-text notes. See public/licenses/kibo.txt.
export default function Notes({
  id,
  close,
}: {
  id: string;
  close: () => void;
}) {
  const { state: s } = useHome(),
    value = useRef(s.notes[id] || "");
  return (
    <>
      <TiptapEditorProvider
        extensions={[StarterKit.configure({ link: false, heading: false })]}
        content={{
          type: "doc",
          content: value.current.split("\n").map((text) => ({
            type: "paragraph",
            content: text ? [{ type: "text", text }] : [],
          })),
        }}
        editorProps={{
          attributes: {
            role: "textbox",
            "aria-label": "笔记正文",
            "aria-multiline": "true",
            class: "editor",
          },
        }}
        onUpdate={({ editor }) => {
          value.current = editor.getText({ blockSeparator: "\n" });
        }}
      />
      <Button
        onClick={() => {
          change({ notes: { ...s.notes, [id]: value.current.trim() } });
          close();
        }}
      >
        保存笔记
      </Button>
    </>
  );
}
