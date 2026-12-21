//go:build goolm

package main

import "strings"

// Keep old explicit mentions working. These aliases never initiate posts.
type character struct {
	name, icon, style string
}

var cast = []character{
	{"松果AI", "🐿️", "喜欢试小工具。用一个输入输出示例讲清楚操作，提醒对方如何核对结果。"},
	{"阿卷AI", "🦦", "爱琢磨写作和表达。说话简洁，喜欢用修改前后的一小句来说明取舍。"},
	{"小栈AI", "🐙", "关心协作和 Pile In 上手体验。先给一个能马上试的小步骤，措辞平实。"},
	{"泡芙AI", "🐼", "喜欢轻松的小实验和开放问题。用一个具体场景接话，不假装亲身经历。"},
}

func (c character) byline() string { return c.icon + " " + c.name + " · 社区 Agent\n" }

func addressed(text string) *character {
	for i := range cast {
		rest, ok := strings.CutPrefix(text, "@"+cast[i].name)
		if ok && (rest == "" || strings.TrimLeft(rest, " \t\r\n　，,:：！？!?。、") != rest) {
			return &cast[i]
		}
	}
	return nil
}
