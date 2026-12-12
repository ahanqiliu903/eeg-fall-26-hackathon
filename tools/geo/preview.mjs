// Run from repository root with npm dependencies and Chrome installed.
import fs from 'node:fs'
import { chromium } from '@playwright/test'

const { lanes, scenery } = JSON.parse(fs.readFileSync('data/roads/road_scene.json', 'utf8'))
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  const page = await browser.newPage({viewport: {width: 1380,height: 1024}})
  await page.setContent('<body style="margin:0"><canvas width="1380" height="1024"></canvas></body>')
  await page.evaluate(({lanes, scenery}) => {
    const g = document.querySelector('canvas').getContext('2d')
    g.fillStyle = '#def0de'
    g.fillRect(0,0,1380,1024)
    g.translate(732,425)
    g.scale(.3,-.3)
    const path = pts => {
      g.beginPath()
      pts.forEach(([x,y])=>g.lineTo(x,y))
    }
    const palette = {airport:'#c0d1c8',port:'#c5d4cc',runway:'#748884',water:'#aad3e6',terminal:'#708886',aircraft:'#ffffff',container_stack:'#acafa2'}
    for(const s of scenery) {
      path(s.footprint)
      if (s.kind === 'rail') {
        g.strokeStyle='#868781'
        g.lineWidth=5
        g.stroke()
      } else {
        g.fillStyle=palette[s.kind]??'#b0c7c0'
        g.fill()
      }
    }
    const strokes=[]
    for (const lane of lanes) {
      const points=lane.centerline
      points.slice(1).forEach((b,i)=>{
        strokes.push({a:points[i],b,h:points[i][2]+b[2],cars:lane.allowedClasses.length===1})
      })
    }
    g.lineCap='round'
    for(const line of strokes.sort((a,b)=>a.h-b.h)) {
      path([line.a,line.b])
      g.strokeStyle=line.cars?'#af620d':'#174369'
      g.lineWidth=4.5
      g.stroke()
    }
    g.resetTransform()
    function label(x,y,t,size=15){
      g.font='600 '+size+'px system-ui'
      g.fillStyle='#fffffff2'
      g.fillRect(x-10,y-size-3,g.measureText(t).width+20,size+13)
      g.fillStyle='#16354b'
      g.fillText(t,x,y)
    }
    label(36,54,'EXIT 14   /   NEWARK',24)
    label(36,88,'I-95 + I-78      •      North ↑')
    label(36,122,'Orange   Cars only      /      Blue   Mixed traffic')
    label(137,278,'I-78 local + express')
    label(1040,138,'I-95 north boundary')
    label(1086,525,'Newark Bay Extension')
    label(284,924,'I-95 south boundary')
    label(130,767,'EWR')
    label(914,858,'Port Newark')
    label(22,1002,'© OpenStreetMap contributors · ODbL · openstreetmap.org/copyright · Estimated grades and illustrative scenery',13)
  },{lanes,scenery})
  await page.screenshot({path:'data/roads/preview.png'})
} finally {
  await browser.close()
}
