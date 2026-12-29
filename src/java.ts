import { javaProgram, report, type Program, type Issue } from "./javaSource";
import { counterTask, formParams, initParams, type Mode } from "./program";

export function starter(mode: Mode, stem: string) {
  if (mode === "JSP") return "<%\n    \n%>";
  if (mode === "Servlet")
    return `protected void ${method(stem)}(HttpServletRequest request, HttpServletResponse response)
        throws ServletException, IOException {

}`;
  if (mode === "JDBC")
    return "try {\n    \n} catch (Exception e) {\n    e.printStackTrace();\n}";
  return `import java.util.*;

public class Main {
    public static void main(String[] args) throws Exception {

    }
}`;
}
const method = (stem: string) =>
  /doPost\s*\(/i.test(stem) ? "doPost" : "doGet";
const literal = (s: string) => JSON.stringify(s);
function lookup(rows: string[][]) {
  return (
    rows
      .map(
        ([name, value]) =>
          `if (${literal(name)}.equals(name)) return ${literal(value)};`,
      )
      .join("\n") + "return null;"
  );
}

// Only the APIs used by the practice exercises are simulated. No server or database is contacted.
function webApi(stem: string) {
  return `
class ServletException extends Exception {
    ServletException() {} ServletException(String message) {super(message);}
}
class ServletConfig {
    public String getInitParameter(String name) {${lookup(initParams(stem))}}
}
class HttpServlet extends ServletConfig {
    final ServletContext context = new ServletContext();
    protected void doGet(HttpServletRequest request,HttpServletResponse response) throws ServletException, IOException {throw new ServletException("请实现 doGet 方法");}
    protected void doPost(HttpServletRequest request,HttpServletResponse response) throws ServletException, IOException {throw new ServletException("请实现 doPost 方法");}
    public ServletConfig getServletConfig(){return this;}
    public ServletContext getServletContext(){return context;}
}
class ServletContext {
    final Map<String,Object> attrs = new HashMap<>();
    public Object getAttribute(String name){return attrs.get(name);}
    public void setAttribute(String name, Object value){attrs.put(name,value);}
    public RequestDispatcher getRequestDispatcher(String path){return new RequestDispatcher(path);}
}
class RequestDispatcher {
    final String path;
    RequestDispatcher(String path){this.path=path;}
    public void forward(HttpServletRequest request, HttpServletResponse response) throws ServletException, IOException {
        System.out.println("FORWARD " + (path.startsWith("/") ? path : "/"+path));
    }
}
class HttpServletRequest {
    public String getParameter(String name){${lookup(formParams(stem))}}
    public String getContextPath(){return "/app";}
    public String getMethod(){return "${method(stem) === "doPost" ? "POST" : "GET"}";}
    public RequestDispatcher getRequestDispatcher(String path){return new RequestDispatcher(path);}
    public void setCharacterEncoding(String charset){}
}
class PrintWriter {
    public void print(Object value){System.out.print(value);}
    public void println(Object value){System.out.println(value);}
    public void println(){System.out.println();}
    public void write(String value){print(value);}
    public void flush(){} public void close(){}
}
class HttpServletResponse {
    public void setContentType(String type){}
    public void setCharacterEncoding(String charset){}
    public PrintWriter getWriter(){return new PrintWriter();}
    public void sendRedirect(String path) throws IOException { System.out.println("REDIRECT " + path); }
}`;
}

const jdbcApi = `
class DriverManager {
    public static Class<?> loadDriver(){return DriverManager.class;}
    public static Connection getConnection(String url, String user, String password){return new Connection();}
}
class Connection implements AutoCloseable {
    public Statement createStatement(){return new Statement();}
    public void close(){}
}
class Statement implements AutoCloseable {
    public boolean execute(String sql){System.out.println(sql);return false;}
    public int executeUpdate(String sql){execute(sql);return 1;}
    public void close(){}
}`;

function jsp(code: string) {
  if (!code.includes("<%") && !/^\s*</.test(code)) return code;
  const parts = code.split(/<%([\s\S]*?)%>/);
  return parts
    .map((part, i) => {
      if (i % 2 === 0) {
        if (part.includes("<%")) throw Error("JSP 代码块缺少 %>");
        return part
          .split("\n")
          .map((s, j) =>
            s || j ? `out.print(${literal((j ? "\n" : "") + s)});` : "",
          )
          .join("\n");
      }
      if (part.startsWith("@") || part.startsWith("--")) return "";
      if (part.startsWith("!"))
        throw Error("暂不支持 JSP 声明，请使用 <% ... %> 脚本片段");
      return part.startsWith("=") ? `out.print(${part.slice(1)});` : part;
    })
    .join("");
}

function prepare(mode: Mode, stem: string, code: string): Program {
  if (mode === "Java") return javaProgram(code);
  let prefix = "",
    suffix = "",
    mainClass = "Main";
  code = code.replace(
    /\b(?:package\s+[\w.]+|import\s+(?:(?:jakarta|javax)\.servlet[\w.*]*|java\.sql\.[\w*]+|java\.io\.PrintWriter))\s*;/g,
    "",
  );
  prefix = "import java.io.*; import java.util.*;\n";
  if (mode === "JDBC") {
    code = code.replace(
      /Class\.forName\(\s*"com\.mysql\.(?:cj\.)?jdbc\.Driver"\s*\)/g,
      "DriverManager.loadDriver()",
    );
    prefix +=
      "public class Main { public static void main(String[] args) throws Exception {\n";
    suffix = "\n}}" + jdbcApi;
  } else {
    const name =
      mode === "Servlet" &&
      code.match(/\bclass\s+(\w+)\s+extends\s+HttpServlet/);
    if (name) code = code.replace(/\bpublic\s+(?=class\s+)/, "");
    else {
      prefix += "class Exercise extends HttpServlet {\n";
      if (mode === "JSP" || !/\bvoid\s+do(?:Get|Post)\s*\(/.test(code)) {
        prefix += `protected void ${method(stem)}(HttpServletRequest request, HttpServletResponse response) throws ServletException, IOException {\n`;
        if (mode === "JSP") {
          prefix +=
            "PrintWriter out=response.getWriter(); ServletContext application=getServletContext();\n";
          code = jsp(code);
        }
        suffix += "\n}";
      }
      suffix += "\n}";
    }
    const count = mode === "JSP" && counterTask(stem);
    const type = name ? name[1] : "Exercise";
    mainClass = "LabRunner";
    suffix +=
      `\nclass LabRunner {
        public static void main(String[] args) throws Exception {
          ${type} page = new ${type}();
          for(int i=0;i<${count ? 2 : 1};i++){
            page.${method(stem)}(new HttpServletRequest(), new HttpServletResponse());
            ${count ? 'System.out.println(); System.out.println("COUNT " + page.context.attrs.values().toString().replace("[", "").replace("]", ""));' : ""}
          }
        }
      }` + webApi(stem);
  }
  return {
    source: prefix + code + suffix,
    mainClass,
    insertion: 0,
    prefix,
    lineOnly: true,
  };
}

export const javaUnavailable =
  "当前设备暂不支持 Java 在线编译，可在电脑浏览器使用";

export function supportsJava() {
  // The bundled TeaVM compiler requires WebAssembly GC (an empty struct type).
  try {
    return (
      typeof Worker === "function" &&
      typeof WebAssembly !== "undefined" &&
      WebAssembly.validate(
        new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 3, 1, 95, 0]),
      )
    );
  } catch {
    return false;
  }
}

// Engines receive the original draft and return positions in that draft.
// Only the local adapter knows about Main.java, TeaVM and the worker protocol.
export interface JavaEngine {
  label: string;
  available: () => boolean;
  run: (
    request: { mode: Mode; stem: string; draft: string; input: string },
    signal: AbortSignal,
    ready: () => void,
  ) => Promise<{ output: string; error: string; issues: Issue[] }>;
}

export const localJava: JavaEngine = {
  label: "本地 Java",
  available: supportsJava,
  run({ mode, stem, draft, input }, signal, ready) {
    const program = prepare(mode, stem, draft);
    return new Promise((resolve, reject) => {
      if (!supportsJava()) return reject(Error(javaUnavailable));
      let worker: Worker;
      try {
        worker = new Worker("/java-lab/worker-java.js");
      } catch {
        return reject(Error(javaUnavailable));
      }
      let timeout = window.setTimeout(() => fail(javaUnavailable), 45000);
      const stop = () => fail("已停止运行");
      function close() {
        worker.terminate();
        clearTimeout(timeout);
        signal.removeEventListener("abort", stop);
      }
      function fail(reason: string) {
        close();
        reject(Error(reason));
      }
      signal.addEventListener("abort", stop);
      worker.onerror = () => fail(javaUnavailable);
      worker.onmessage = ({ data: d }) => {
        if (d.type === "initialized") {
          clearTimeout(timeout);
          timeout = window.setTimeout(
            () => fail("运行超过 15 秒，已终止。请检查循环或输入。"),
            15000,
          );
          ready();
          worker.postMessage({
            cmd: "run",
            source: program.source,
            mainClass: program.mainClass,
            input,
          });
        } else if (d.type === "init-error") fail(javaUnavailable);
        else if (d.type === "result") {
          close();
          const result = report(
            program,
            draft,
            d.diagnostics ?? [],
            String(d.stderr || d.error || ""),
          );
          resolve({
            output: d.stdout ?? "",
            issues: result.issues,
            error: d.ok && !d.stderr ? "" : result.error || "运行失败",
          });
        }
      };
      worker.onmessageerror = () => fail(javaUnavailable);
      try {
        worker.postMessage({ cmd: "init" });
      } catch {
        fail(javaUnavailable);
      }
    });
  },
};
