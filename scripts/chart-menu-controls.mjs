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

export async function selectChartPane(page,pane){
  const target=page.getByTestId(`pane-${pane}`);
  if(!await target.evaluate(node=>node.classList.contains('active'))){
    // The header's left padding selects the pane without using a toolbar control.
    await target.locator('.pane-toolbar').click({position:{x:1,y:12}});
  }
}

export async function openChartIndicators(page,pane='0'){
  await selectChartPane(page,pane);
  await button(page,'Indicators').click();
}

export async function openChartData(page,pane='0'){
  const panel=page.getByTestId(`pane-${pane}`).locator('.history-controls');
  if(!await panel.isVisible()){
    await selectChartPane(page,pane);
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

export async function openInspectionTab(page,name){
  const rail=button(page,'Object Tree & Data Window');
  if(await rail.getAttribute('aria-expanded')!=='true') await rail.click();
  await page.getByRole('tab',{name,exact:true}).click();
}
