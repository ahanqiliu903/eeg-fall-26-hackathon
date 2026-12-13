import { expect, test, type Page } from '@playwright/test'

// Too slow to draw in software, so CI leaves these out like design.spec.ts. Run them with E2E_GPU=1.
test.skip(!!process.env.CI && !process.env.E2E_GPU, 'Needs a graphics card')
// Read real rendered poses; actions always use the visible controls and canvas.
async function view(page: Page) {
  return page.evaluate(async () => {
    const source = '/src/render/view.ts'
    const { useViewStore } = await import(/* @vite-ignore */ source)
    const probe = (window as any).__interstate
    const vehicle = probe?.stage.motion.tracks.get(useViewStore.getState().povVehicleId)
    const pos = probe?.camera.position
    const target = probe?.cameraTarget
    return {
      pos:pos ? {x:pos.x,y:pos.y,z:pos.z}:null,
      target:target ? {x:target.x,y:target.y,z:target.z}:null,
      fov:probe?.camera.fov,
      pov:useViewStore.getState().povVehicleId,
      selected:probe?.stage.live.selectedVehicleId,
      car:vehicle ? {x:vehicle.pos.x,y:vehicle.pos.y,z:vehicle.pos.z,length:vehicle.lengthM}:null,
      speed:probe?.stage.live.snapshot?.speedTarget,
      heading:useViewStore.getState().headingDeg,
    }
  })
}
const distance = (v:Awaited<ReturnType<typeof view>>) => v.pos && v.target
  ? Math.hypot(v.pos.x-v.target.x,v.pos.y-v.target.y,v.pos.z-v.target.z) : 0

async function start(page:Page) {
  await page.goto('/')
  const choice = page.getByRole('radio', {name:/FDR Drive/})
  await expect(choice).toBeEnabled()
  await choice.check({force:true})
  await page.getByText('Date, time and seed',{exact:true}).click()
  await page.getByLabel('Date',{exact:true}).fill('2026-12-14')
  await page.getByLabel('Local time (ET)',{exact:true}).fill('07:00')
  await page.getByRole('button',{name:'Start simulation',exact:true}).click()
  await expect(page.getByRole('button',{name:'Pause',exact:true})).toBeEnabled()
  await expect.poll(() => page.evaluate(() => (window as any).__interstate?.stage.live.snapshot?.vehicles.length ?? 0)).toBeGreaterThan(15)
  await page.waitForTimeout(4500) // Let the map's opening flight settle.
}
async function end(page:Page) {
  const exit=page.getByRole('button',{name:'Exit to road select',exact:true})
  if (await exit.isVisible()) await exit.click()
}
async function pause(page:Page) {
  await page.getByRole('button',{name:'Pause',exact:true}).click()
  await expect.poll(async()=>(await view(page)).speed).toBe(0)
  await page.waitForTimeout(300)
}
async function chooseVehicle(page:Page) {
  const canvas=page.getByRole('application',{name:/^Traffic map/}).locator('canvas')
  const box=(await canvas.boundingBox())!
  const options=await page.evaluate(() => {
    const p=(window as any).__interstate
    return [...p.stage.motion.tracks.values()].filter((v:any)=>!v.leaving).map((v:any)=>{
      const point=p.camera.position.clone().set((v.pos.x+v.rear.x)/2,v.pos.y+1,(v.pos.z+v.rear.z)/2).project(p.camera)
      return {id:v.id,x:(point.x+1)/2,y:(1-point.y)/2,z:point.z}
    }).filter((v:any)=>v.z<1&&v.x>.23&&v.x<.73&&v.y>.25&&v.y<.72)
  })
  for(const candidate of options.slice(0,20)) {
    await canvas.click({position:{x:box.width*candidate.x,y:box.height*candidate.y}})
    if(await page.getByRole('region',{name:'Selected vehicle',exact:true}).isVisible())return
  }
  throw new Error('No visible moving vehicle could be selected through the canvas')
}

test('control settings persist and custom camera keys, sensitivity and scroll direction work',async({page},info)=>{
  try {
    await start(page)
    await pause(page)
    await page.getByRole('button',{name:'Controls settings',exact:true}).click()
    const panel=page.getByRole('dialog',{name:'Controls settings',exact:true})
    await expect(panel).toBeVisible()
    await panel.getByRole('slider',{name:'Pan sensitivity',exact:true}).fill('1.7')
    await panel.getByRole('slider',{name:'Zoom sensitivity',exact:true}).fill('1.4')
    await panel.getByRole('checkbox',{name:'Invert scroll direction',exact:true}).check()
    await panel.getByRole('button',{name:'Change Move forward key',exact:true}).click()
    await page.keyboard.press('d')
    await expect(panel.getByRole('alert')).toContainText('already assigned')
    await page.keyboard.press('i')
    await expect(panel.getByRole('button',{name:'Change Move forward key',exact:true})).toContainText('I')
    await page.screenshot({path:info.outputPath('controls-settings.png')})
    await page.keyboard.press('Escape')
    await expect(panel).not.toBeVisible()
    const before=await view(page)
    await page.keyboard.down('i');await page.waitForTimeout(500);await page.keyboard.up('i')
    await expect.poll(async()=>{
      const now=await view(page)
      return now.target&&before.target?Math.hypot(now.target.x-before.target.x,now.target.z-before.target.z):0
    }).toBeGreaterThan(10)
    const canvas=page.getByRole('application',{name:/^Traffic map/}).locator('canvas')
    const box=(await canvas.boundingBox())!
    await page.mouse.move(box.x+box.width*.55,box.y+box.height*.6)
    const prior=distance(await view(page))
    await page.mouse.wheel(0,-400)
    await expect.poll(async()=>distance(await view(page))).toBeGreaterThan(prior*1.02)
    await end(page)
    await page.reload()
    await start(page)
    await page.getByRole('button',{name:'Controls settings',exact:true}).click()
    await expect(panel.getByRole('slider',{name:'Pan sensitivity',exact:true})).toHaveValue('1.7')
    await expect(panel.getByRole('checkbox',{name:'Invert scroll direction',exact:true})).toBeChecked()
    await expect(panel.getByRole('button',{name:'Change Move forward key',exact:true})).toContainText('I')
    await panel.getByRole('button',{name:'Reset controls',exact:true}).click()
    await expect(panel.getByRole('slider',{name:'Pan sensitivity',exact:true})).toHaveValue('1')
    await expect(panel.getByRole('checkbox',{name:'Invert scroll direction',exact:true})).not.toBeChecked()
    await page.keyboard.press('Escape')
  }finally{await end(page)}
})

test('compass displays all directions and vehicle POV follows, exits home and handles departure',async({page},info)=>{
  try{
    await start(page)
    await pause(page)
    const homeDistance=distance(await view(page))
    const compass=page.getByRole('button',{name:/Face north\. Now facing/})
    for(const direction of ['N','E','S','W']) await expect(compass.getByText(direction,{exact:true})).toBeVisible()
    await page.keyboard.down('ArrowRight');await page.waitForTimeout(450);await page.keyboard.up('ArrowRight')
    await compass.click()
    await expect.poll(async()=>{
      const heading=(await view(page)).heading
      return Math.min(heading,360-heading)
    }).toBeLessThan(2)
    await chooseVehicle(page)
    await page.getByRole('button',{name:'Vehicle POV',exact:true}).click()
    await expect(page.getByRole('button',{name:'Exit POV',exact:true})).toBeVisible()
    await expect.poll(async()=>{
      const p=await view(page)
      return p.pov&&p.pos&&p.car?Math.hypot(p.pos.x-p.car.x,p.pos.z-p.car.z):1000
    }).toBeLessThan(20)
    const initial=await view(page)
    expect(initial.fov).toBeGreaterThan(50)
    expect(initial.pos!.y-initial.car!.y).toBeGreaterThan(.6)
    expect(initial.pos!.y-initial.car!.y).toBeLessThan(5)
    expect(initial.speed).toBe(0)
    await page.screenshot({path:info.outputPath('vehicle-pov.png')})
    const slider=page.getByRole('slider',{name:'Simulation speed',exact:true})
    await page.getByRole('button',{name:'1×, Real time',exact:true}).click()
    await expect.poll(async()=>(await view(page)).speed).toBe(1)
    await expect.poll(async()=>{
      const p=await view(page)
      return p.pos?Math.hypot(p.pos.x-initial.pos!.x,p.pos.z-initial.pos!.z):0
    }).toBeGreaterThan(5)
    await page.getByRole('button',{name:'Exit POV',exact:true}).click()
    await expect.poll(async()=>(await view(page)).pov).toBeNull()
    await expect.poll(async()=>distance(await view(page))).toBeGreaterThan(homeDistance*.9)
    await pause(page)
    await chooseVehicle(page)
    await page.getByRole('button',{name:'Vehicle POV',exact:true}).click()
    await page.keyboard.press('Escape')
    await expect.poll(async()=>(await view(page)).pov).toBeNull()
    await expect.poll(async()=>distance(await view(page))).toBeGreaterThan(homeDistance*.9)
    await chooseVehicle(page)
    await page.getByRole('button',{name:'Vehicle POV',exact:true}).click()
    await slider.focus();await slider.press('End')
    await expect.poll(async()=>(await view(page)).speed).toBe(120)
    await expect.poll(async()=>(await view(page)).pov,{timeout:45_000}).toBeNull()
    await expect.poll(async()=>distance(await view(page))).toBeGreaterThan(homeDistance*.9)
    await page.screenshot({path:info.outputPath('compass-default-view.png')})
  }finally{await end(page)}
})

test('opening the road builder leaves the driver view for a useful overview',async({page})=>{
  try{
    await page.goto('/')
    await page.getByRole('button',{name:/Start building/}).click()
    await expect(page.getByRole('button',{name:'Pause',exact:true})).toBeEnabled()
    await page.getByRole('button',{name:'Skip to first jam',exact:true}).click()
    await expect(page.getByRole('button',{name:'Show the jam',exact:true})).toBeVisible({timeout:60_000})
    await page.waitForTimeout(1500) // The camera flies to the jam.
    const overview=distance(await view(page))
    await chooseVehicle(page)
    await page.getByRole('button',{name:'Vehicle POV',exact:true}).click()
    await expect.poll(async()=>(await view(page)).fov).toBeGreaterThan(50)
    await page.getByRole('button',{name:'Build roads',exact:true}).click()
    await expect(page.getByRole('region',{name:'Build roads',exact:true})).toBeVisible()
    await expect.poll(async()=>(await view(page)).pov).toBeNull()
    await expect.poll(async()=>distance(await view(page))).toBeGreaterThan(overview*.9)
  }finally{await end(page)}
})
