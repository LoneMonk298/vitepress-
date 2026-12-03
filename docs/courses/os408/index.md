---
title: 操作系统 408 · 考点导图
description: 五章考点按节点组织，节点带 ▶ 的点一下直接弹出对应 B 站视频，方便复习时随时补漏。
outline: deep
---

<script setup>
import { data as videos } from './videos.data.js'

const total = videos.length

const ch1 = `flowchart TD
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
    click a7 href "#v-c1-syscall"`

const ch2 = `flowchart TD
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
    click b9 href "#v-c2-banker"`

const ch3 = `flowchart TD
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
    click c7 href "#v-c3-vm"`

const ch4 = `flowchart TD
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
    click d7 href "#v-c5-time"`

const ch5 = `flowchart TD
    e1["I/O 层次：用户 → 系统调用 → 设备无关 → 驱动 → 硬件"] --> e2["I/O 控制方式"]
    e2 --> e3["轮询 / 中断 / DMA / 通道"]
    e1 --> e4["缓冲：单缓冲 双缓冲 循环缓冲"]
    e1 --> e5["SPOOLing 假脱机"]
    e2 --> e6["设备分配与设备独立性"]
    click e1 href "#v-c5-io"
    click e2 href "#v-c5-io"
    click e4 href "#v-c5-spool"
    click e5 href "#v-c5-spool"`
</script>

# 操作系统 408 · 考点导图

复习到某个节点想不起细节，点节点上的 **▶** 就会在侧边弹出对应视频，可全屏、可换下一条。
视频清单全部在 `docs/courses/os408/videos.tsv` 里，**加一条就是加一行**，共 {{ total }} 条。

<VideoDrawer />

> 没有配视频的节点点了没反应，说明还没录到那条，直接看正文即可。

## 第 1 章 操作系统概述

<MermaidChart :code="ch1" />

必背三条：并发与并行的区别；用户态→内核态只有中断/异常/陷入这一条路；中断隐指令由硬件完成（关中断、存断点、寻址）。

## 第 2 章 进程与线程

<MermaidChart :code="ch2" />

必背三条：PCB 常驻内存、是进程存在的唯一标志；调度算法一定先算带权周转时间再比较；死锁四个条件缺一不可，破坏任一即可预防。

## 第 3 章 内存管理

<MermaidChart :code="ch3" />

必背三条：逻辑地址→物理地址每一步都要写清楚「查哪张表、查几级」；TLB 命中与未命中差一次还是两次访存；FIFO 会出现 Belady 异常，LRU 不会。

## 第 4 章 文件管理

<MermaidChart :code="ch4" />

必背三条：三种物理结构的随机访问能力与碎片代价；索引结点里存的是指针不是文件名；磁盘调度题先画磁道号顺序再算移动总量。

## 第 5 章 I/O 管理

<MermaidChart :code="ch5" />

必背三条：DMA 与中断的核心差别是「数据搬运是否经过 CPU」；单缓冲与双缓冲的每块处理时间公式要会推；SPOOLing 用磁盘把独占设备改造成共享设备。

## 增删视频怎么改

只动一个文件：`docs/courses/os408/videos.tsv`，一行一条，制表符分隔。

| 列 | 含义 |
| --- | --- |
| key | 节点标识，和导图里 `click 节点 href "#v-key"` 的 `key` 对应 |
| bv | B 站 BV 号，如 `BV1YE411D7nH` |
| ch | 章节，抽屉里按它分组显示 |
| node | 考点名，显示在抽屉标题与清单 |
| title | 视频标题 |
| note | 备注，可留空 |

删掉一行就少一条；改 `bv` 就换视频；新节点只要在图里加 `click` 一行即可。
