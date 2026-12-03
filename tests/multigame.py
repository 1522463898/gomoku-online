#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
多游戏接口测试：围棋 / 中国象棋走完整流程。
用法： python tests/multigame.py [base_url]
"""
import json
import sys
import time
import urllib.request
import urllib.error
import http.cookiejar

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8080/api.php"

PASS = 0
FAIL = 0
FAILURES = []


def check(name, cond, extra=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  \033[32m✓\033[0m {name}")
    else:
        FAIL += 1
        FAILURES.append(f"{name} {extra}")
        print(f"  \033[31m✗\033[0m {name}  {extra}")


class Session:
    def __init__(self, label):
        self.label = label
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPCookieProcessor(self.jar),
        )

    def call(self, action, **params):
        req = urllib.request.Request(
            BASE + "?action=" + action,
            data=json.dumps(params).encode("utf-8"),
            headers={"Content-Type": "application/json"})
        try:
            with self.opener.open(req, timeout=40) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return {"ok": False, "error": f"HTTP {e.code}"}
        except Exception as e:  # noqa
            return {"ok": False, "error": str(e)}

    def ok(self, action, **params):
        r = self.call(action, **params)
        if not r.get("ok"):
            raise AssertionError(f"[{self.label}] {action} 失败: {r}")
        return r


def section(t):
    print(f"\n\033[36m▌{t}\033[0m")


def main():
    ts = str(int(time.time()))
    a = Session("A")
    b = Session("B")
    a.ok("register", username="mg_a" + ts, password="pass1234", nickname="甲")
    b.ok("register", username="mg_b" + ts, password="pass1234", nickname="乙")

    # =========================================================
    section("1. 游戏清单")
    r = a.ok("lobby")
    ids = [g["id"] for g in r["games"]]
    check("大厅返回三个游戏", ids == ["gomoku", "go", "chess"], ids)
    go = [g for g in r["games"] if g["id"] == "go"][0]
    check("围棋支持 9/13/19 路", go["sizes"] == [9, 13, 19], go["sizes"])

    # =========================================================
    section("2. 围棋：建房与落子")
    r = a.ok("create", game="go", boardSize=9, mode="open", mySide=0, isPublic=True)
    code = r["room"]["code"]
    check("房间带游戏标识", r["room"]["game"] == "go", r["room"].get("game"))
    check("棋盘 9 路", r["room"]["boardSize"] == 9)

    r = b.ok("join", code=code)
    check("对手加入后开局", r["room"]["status"] == 1)

    r = a.ok("place", code=code, move=[4, 4])
    check("黑棋落在 (4,4)", r["room"]["moves"] == [[4, 4]], r["room"]["moves"])

    r = b.call("place", code=code, move=[4, 4])
    check("同一点不能重复落子", not r.get("ok"), r)

    r = b.ok("place", code=code, move=[3, 3])
    check("白棋落子成功", r["room"]["moveCount"] == 2)

    r = a.call("place", code=code, move=[0, 0], x=0)
    check("走法格式用 move 数组", r.get("ok") is True, r)

    # =========================================================
    section("3. 围棋：提子")
    r = a.ok("create", game="go", boardSize=9, mode="open", mySide=0, isPublic=False)
    c2 = r["room"]["code"]
    b.ok("join", code=c2)
    seq = [
        (a, [0, 1]), (b, [1, 1]),
        (a, [1, 0]), (b, [-1, -1]),
        (a, [2, 1]), (b, [-1, -1]),
        (a, [1, 2]),
    ]
    last = None
    for sess, mv in seq:
        last = sess.ok("place", code=c2, move=mv)
    info = last["room"]["gameInfo"]
    check("黑方提掉 1 子", info["cap"][0] == 1, info)
    check("白方提子数为 0", info["cap"][1] == 0, info)

    # =========================================================
    section("4. 围棋：弃手与数子终局")
    r = b.ok("place", code=c2, move=[-1, -1])
    check("白方弃一手", r["room"]["gameInfo"]["passes"] == 1, r["room"]["gameInfo"])
    check("只弃一手还没终局", r["room"]["status"] == 1)

    r = a.ok("place", code=c2, move=[-1, -1])
    check("双方连续弃手后终局", r["room"]["status"] == 2, r["room"]["status"])
    check("终局原因 score", r["room"]["winReason"] == "score", r["room"]["winReason"])
    check("分出了胜负", r["room"]["winner"] in (0, 1), r["room"]["winner"])

    # =========================================================
    section("5. 围棋：自杀被拒绝")
    r = a.ok("create", game="go", boardSize=9, mode="open", mySide=0, isPublic=False)
    c3 = r["room"]["code"]
    b.ok("join", code=c3)
    for sess, mv in [(a, [0, 1]), (b, [-1, -1]), (a, [1, 0]), (b, [-1, -1]),
                     (a, [2, 1]), (b, [-1, -1]), (a, [1, 2])]:
        sess.ok("place", code=c3, move=mv)
    r = b.call("place", code=c3, move=[1, 1])
    check("自杀被服务端拒绝", not r.get("ok"), r)
    check("错误信息提到自杀", "自杀" in (r.get("error") or ""), r.get("error"))

    # =========================================================
    section("6. 象棋：开局与走法校验")
    r = a.ok("create", game="chess", mode="open", mySide=0, isPublic=True)
    cc = r["room"]["code"]
    check("象棋房间游戏标识", r["room"]["game"] == "chess", r["room"].get("game"))
    b.ok("join", code=cc)

    r = a.ok("place", code=cc, move=[1, 9, 2, 7])
    check("红马走日成功", r["room"]["moveCount"] == 1, r["room"]["moves"])

    r = b.call("place", code=cc, move=[1, 0, 3, 1])
    check("黑方蹩马腿被拒绝", not r.get("ok"), r)

    r = b.ok("place", code=cc, move=[1, 0, 2, 2])
    check("黑马正常走日", r["room"]["moveCount"] == 2)

    r = a.call("place", code=cc, move=[0, 9, 0, 5])
    check("红车不能穿过自己的兵", not r.get("ok"), r)

    r = a.call("place", code=cc, move=[1, 0, 2, 2])
    check("不能动对方的子", not r.get("ok"), r)

    r = a.call("place", code=cc, move=[4, 9, 4, 7])
    check("帅不能一次走两格", not r.get("ok"), r)

    # =========================================================
    section("7. 象棋：记谱与状态")
    r = a.ok("state", code=cc)
    check("返回棋谱长度", r["room"]["moveCount"] == 2, r["room"]["moveCount"])
    check("附带 check 状态", "check" in r["room"]["gameInfo"], r["room"]["gameInfo"])

    # =========================================================
    section("8. 大厅按游戏过滤")
    r = a.ok("lobby", game="chess")
    games = set(x["game"] for x in r["rooms"])
    check("只返回象棋房间", games <= {"chess"}, games)
    check("象棋房间在列表里", cc in [x["code"] for x in r["rooms"]])

    r = a.ok("lobby", game="go")
    games = set(x["game"] for x in r["rooms"])
    check("只返回围棋房间", games <= {"go"}, games)

    r = a.ok("lobby")
    check("按游戏统计", "byGame" in r["stats"] and "chess" in r["stats"]["byGame"], r["stats"].keys())

    # =========================================================
    section("9. 快速匹配按游戏隔离")
    d = Session("D")
    e = Session("E")
    d.ok("guest")
    e.ok("guest")
    r = d.ok("quick", game="go")
    qcode = r["room"]["code"]
    check("围棋匹配创建围棋房间", r["room"]["game"] == "go", r["room"]["game"])
    r = e.ok("quick", game="chess")
    check("象棋匹配不会进围棋房", r["room"]["code"] != qcode, r["room"]["code"])
    check("匹配到象棋房", r["room"]["game"] == "chess", r["room"]["game"])

    # =========================================================
    section("10. 人机对战（三游戏）")
    for game, mv in [("gomoku", [7, 7]), ("go", [4, 4]), ("chess", [1, 9, 2, 7])]:
        r = a.ok("create", game=game, mode="ai", mySide=0, aiSide=1, aiLevel=1, isPublic=False)
        ac = r["room"]["code"]
        check(f"{game} 人机房开局", r["room"]["status"] == 1)
        check(f"{game} AI 座位已标记", (r["room"]["white"] or {}).get("isAI") is True, r["room"]["white"])
        r = a.ok("place", code=ac, move=mv)
        check(f"{game} 人类走子成功", r["room"]["moveCount"] == 1, r["room"]["moveCount"])
        check(f"{game} 轮到 AI", r["room"]["turn"] == 1, r["room"]["turn"])

    # =========================================================
    section("11. 未知游戏回落")
    r = a.ok("create", game="nope", mode="open", mySide=0, isPublic=False)
    check("未知游戏回落成五子棋", r["room"]["game"] == "gomoku", r["room"]["game"])

    print("\n" + "=" * 56)
    if FAIL == 0:
        print(f"\033[32m全部通过：{PASS} 项\033[0m")
    else:
        print(f"\033[31m失败 {FAIL} 项\033[0m / 通过 {PASS} 项")
        for f in FAILURES:
            print("   - " + f)
    print("=" * 56)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
