import{d as m,a as C,M as O}from"./chunks/theme.Dh2uVTLJ.js";import{_ as P}from"./chunks/ArticleMetadata.gX9PNfPf.js";import{N as S,l as i,b as T,e as t,z as r,Q as o,A as B,p as y,f as D,t as x,i as V,a9 as g}from"./chunks/framework.Dk9-1x0Q.js";const L=JSON.parse('{"title":"操作系统 408 · 考点导图","description":"五章考点按节点组织，节点带 ▶ 的点一下直接弹出对应 B 站视频，方便复习时随时补漏。","frontmatter":{"title":"操作系统 408 · 考点导图","description":"五章考点按节点组织，节点带 ▶ 的点一下直接弹出对应 B 站视频，方便复习时随时补漏。","outline":"deep"},"headers":[],"relativePath":"courses/os408/index.md","filePath":"courses/os408/index.md","lastUpdated":1796275158000}'),A={name:"courses/os408/index.md"},M=Object.assign(A,{setup(F){const n=m.length,s=`flowchart TD
    a1["功能：处理机 / 内存 / 设备 / 文件管理"] --> a2["四大特征：并发 共享 虚拟 异步"]
    a1 --> a3["启动：BIOS → bootsect → setup → system"]
    a1 --> a4["内核态 / 用户态"]
    a4 --> a5["中断与异常"]
    a5 --> a6["中断处理：隐指令 + 服务程序"]
    a1 --> a7["系统调用：用户态进内核的唯一入口"]
    click a1 href "#v-c1-func"
    click a3 href "#v-c1-boot"
    click a4 href "#v-c1-state"
    click a5 href "#v-c1-interrupt"
    click a7 href "#v-c1-syscall"`,f=`flowchart TD
    b1["进程 = PCB + 程序段 + 数据段"] --> b2["三态：就绪 / 运行 / 阻塞"]
    b1 --> b3["线程与多线程模型"]
    b1 --> b4["调度算法：FCFS SJF RR 优先级 多级反馈"]
    b4 --> b5["指标：周转 等待 响应 带权周转"]
    b1 --> b6["同步互斥：PV 操作"]
    b6 --> b7["管程"]
    b1 --> b8["死锁：四必要条件"]
    b8 --> b9["银行家算法：安全性检查"]
    click b1 href "#v-c2-concept"
    click b3 href "#v-c2-thread"
    click b4 href "#v-c2-sched"
    click b6 href "#v-c2-sync"
    click b8 href "#v-c2-deadlock"
    click b9 href "#v-c2-banker"`,b=`flowchart TD
    c1["地址空间与重定位"] --> c2["分页 / 分段 / 段页式"]
    c2 --> c3["页表与地址变换"]
    c3 --> c4["快表 TLB"]
    c3 --> c5["多级页表：解决页表过大"]
    c1 --> c6["虚拟内存"]
    c6 --> c7["页面置换：OPT FIFO LRU CLOCK"]
    c6 --> c8["抖动与工作集"]
    click c1 href "#v-c3-addr"
    click c3 href "#v-c3-addr"
    click c4 href "#v-c3-tlb"
    click c5 href "#v-c3-page"
    click c6 href "#v-c3-vm"
    click c7 href "#v-c3-vm"`,h=`flowchart TD
    d1["文件与目录"] --> d2["逻辑结构：顺序 / 索引 / 索引顺序"]
    d2 --> d3["物理结构：连续 / 链接 / 索引"]
    d3 --> d4["索引结点 inode"]
    d1 --> d5["目录、硬链接与软链接"]
    d1 --> d6["磁盘调度：FCFS SSTF SCAN CSCAN"]
    d6 --> d7["磁盘 I/O 时间：寻道 + 旋转 + 传输"]
    d1 --> d8["空闲空间管理：位示图 / 空闲链表"]
    click d1 href "#v-c4-inode"
    click d3 href "#v-c4-file"
    click d4 href "#v-c4-inode"
    click d6 href "#v-c4-disk"
    click d7 href "#v-c5-time"`,k=`flowchart TD
    e1["I/O 层次：用户 → 系统调用 → 设备无关 → 驱动 → 硬件"] --> e2["I/O 控制方式"]
    e2 --> e3["轮询 / 中断 / DMA / 通道"]
    e1 --> e4["缓冲：单缓冲 双缓冲 循环缓冲"]
    e1 --> e5["SPOOLing 假脱机"]
    e2 --> e6["设备分配与设备独立性"]
    click e1 href "#v-c5-io"
    click e2 href "#v-c5-io"
    click e4 href "#v-c5-spool"
    click e5 href "#v-c5-spool"`;return(a,e)=>{const p=P,u=S("ClientOnly"),v=C,d=O;return i(),T("div",null,[e[6]||(e[6]=t("h1",{id:"操作系统-408-·-考点导图",tabindex:"-1"},[r("操作系统 408 · 考点导图 "),t("a",{class:"header-anchor",href:"#操作系统-408-·-考点导图","aria-label":'Permalink to "操作系统 408 · 考点导图"'},"​")],-1)),o(u,null,{default:B(()=>{var c,l;return[(((c=a.$frontmatter)==null?void 0:c.aside)??!0)&&(((l=a.$frontmatter)==null?void 0:l.showArticleMetadata)??!0)?(i(),y(p,{key:0,article:a.$frontmatter},null,8,["article"])):D("",!0)]}),_:1}),t("p",null,[e[0]||(e[0]=r("复习到某个节点想不起细节，点节点上的 ")),e[1]||(e[1]=t("strong",null,"▶",-1)),e[2]||(e[2]=r(" 就会在侧边弹出对应视频，可全屏、可换下一条。 视频清单全部在 ")),e[3]||(e[3]=t("code",null,"docs/courses/os408/videos.tsv",-1)),e[4]||(e[4]=r(" 里，")),e[5]||(e[5]=t("strong",null,"加一条就是加一行",-1)),r("，共 "+x(V(n))+" 条。",1)]),o(v),e[7]||(e[7]=t("blockquote",null,[t("p",null,"没有配视频的节点点了没反应，说明还没录到那条，直接看正文即可。")],-1)),e[8]||(e[8]=t("h2",{id:"第-1-章-操作系统概述",tabindex:"-1"},[r("第 1 章 操作系统概述 "),t("a",{class:"header-anchor",href:"#第-1-章-操作系统概述","aria-label":'Permalink to "第 1 章 操作系统概述"'},"​")],-1)),o(d,{code:s}),e[9]||(e[9]=t("p",null,"必背三条：并发与并行的区别；用户态→内核态只有中断/异常/陷入这一条路；中断隐指令由硬件完成（关中断、存断点、寻址）。",-1)),e[10]||(e[10]=t("h2",{id:"第-2-章-进程与线程",tabindex:"-1"},[r("第 2 章 进程与线程 "),t("a",{class:"header-anchor",href:"#第-2-章-进程与线程","aria-label":'Permalink to "第 2 章 进程与线程"'},"​")],-1)),o(d,{code:f}),e[11]||(e[11]=t("p",null,"必背三条：PCB 常驻内存、是进程存在的唯一标志；调度算法一定先算带权周转时间再比较；死锁四个条件缺一不可，破坏任一即可预防。",-1)),e[12]||(e[12]=t("h2",{id:"第-3-章-内存管理",tabindex:"-1"},[r("第 3 章 内存管理 "),t("a",{class:"header-anchor",href:"#第-3-章-内存管理","aria-label":'Permalink to "第 3 章 内存管理"'},"​")],-1)),o(d,{code:b}),e[13]||(e[13]=t("p",null,"必背三条：逻辑地址→物理地址每一步都要写清楚「查哪张表、查几级」；TLB 命中与未命中差一次还是两次访存；FIFO 会出现 Belady 异常，LRU 不会。",-1)),e[14]||(e[14]=t("h2",{id:"第-4-章-文件管理",tabindex:"-1"},[r("第 4 章 文件管理 "),t("a",{class:"header-anchor",href:"#第-4-章-文件管理","aria-label":'Permalink to "第 4 章 文件管理"'},"​")],-1)),o(d,{code:h}),e[15]||(e[15]=t("p",null,"必背三条：三种物理结构的随机访问能力与碎片代价；索引结点里存的是指针不是文件名；磁盘调度题先画磁道号顺序再算移动总量。",-1)),e[16]||(e[16]=t("h2",{id:"第-5-章-i-o-管理",tabindex:"-1"},[r("第 5 章 I/O 管理 "),t("a",{class:"header-anchor",href:"#第-5-章-i-o-管理","aria-label":'Permalink to "第 5 章 I/O 管理"'},"​")],-1)),o(d,{code:k}),e[17]||(e[17]=g('<p>必背三条：DMA 与中断的核心差别是「数据搬运是否经过 CPU」；单缓冲与双缓冲的每块处理时间公式要会推；SPOOLing 用磁盘把独占设备改造成共享设备。</p><h2 id="增删视频怎么改" tabindex="-1">增删视频怎么改 <a class="header-anchor" href="#增删视频怎么改" aria-label="Permalink to &quot;增删视频怎么改&quot;">​</a></h2><p>只动一个文件：<code>docs/courses/os408/videos.tsv</code>，一行一条，制表符分隔。</p><table tabindex="0"><thead><tr><th>列</th><th>含义</th></tr></thead><tbody><tr><td>key</td><td>节点标识，和导图里 <code>click 节点 href &quot;#v-key&quot;</code> 的 <code>key</code> 对应</td></tr><tr><td>bv</td><td>B 站 BV 号，如 <code>BV1YE411D7nH</code></td></tr><tr><td>ch</td><td>章节，抽屉里按它分组显示</td></tr><tr><td>node</td><td>考点名，显示在抽屉标题与清单</td></tr><tr><td>title</td><td>视频标题</td></tr><tr><td>note</td><td>备注，可留空</td></tr></tbody></table><p>删掉一行就少一条；改 <code>bv</code> 就换视频；新节点只要在图里加 <code>click</code> 一行即可。</p>',5))])}}});export{L as __pageData,M as default};
