const button=(page,name)=>page.getByRole('button',{name,exact:true});

export const chartStylesMenu=page=>page.getByRole('menu',{name:'Chart styles',exact:true});

export async function selectChartStyle(page,style,trigger='Active chart type'){
  await button(page,trigger).click();
  await chartStylesMenu(page).locator(`[data-style="${style}"]`).click();
}

export async function chartMenuAction(page,name){
  await page.getByLabel('More chart options',{exact:true}).click();
  await button(page,name).click();
}

export async function openChartData(page,pane='0'){
  const target=page.getByTestId(`pane-${pane}`);
  const panel=target.locator('.history-controls');
  if(!await panel.isVisible()){
    if(!await target.evaluate(node=>node.classList.contains('active'))){
      await target.locator('.chart-canvas').click({position:{x:48,y:96}});
    }
    await chartMenuAction(page,'Chart data and source');
  }
  return panel;
}

export const closeChartData=(page,pane='0')=>button(page,`Close chart data pane ${pane}`).click();

export async function openDataProvenance(page,pane='0'){
  const details=(await openChartData(page,pane)).locator('details');
  if(await details.getAttribute('open')===null)await details.locator('summary').click();
  return page.getByTestId(`chart-provenance-${pane}`);
}

export async function openMarketDiagnostics(page){
  await page.getByLabel('More chart options',{exact:true}).click();
  await page.getByTestId('provider-status').click();
}
