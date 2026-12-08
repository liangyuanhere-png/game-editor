local storage = game:GetService("ReplicatedStorage")
local input = game:GetService("UserInputService")
local request = storage:WaitForChild("UpgradeAction")
local config = storage:WaitForChild("BuildConfig")
local gui = Instance.new("ScreenGui")
gui.Name = "UpgradePreview"
gui.ResetOnSpawn = false
gui.Parent = game:GetService("Players").LocalPlayer:WaitForChild("PlayerGui")
local accent = Color3.fromHex(config:WaitForChild("Accent").Value)
local textColor = Color3.fromHex("#edf0f6")
local muted = Color3.fromHex("#a4aab8")
local line = Color3.fromHex("#343740")
local control = Color3.fromHex("#272a31")
local selected = Color3.fromHex("#29344e")
local selectedBorder = Color3.fromHex("#7698e8")
local white = Color3.fromRGB(255, 255, 255)

local function linear(component)
    return if component <= 0.04045 then component / 12.92 else ((component + 0.055) / 1.055) ^ 2.4
end
local luminance = 0.2126 * linear(accent.R) + 0.7152 * linear(accent.G) + 0.0722 * linear(accent.B)
local onAccent = if luminance > 0.179 then Color3.new(0, 0, 0) else white

local backdrop = Instance.new("Frame")
backdrop.Size = UDim2.fromScale(1, 1)
backdrop.BorderSizePixel = 0
backdrop.BackgroundColor3 = Color3.fromHex("#131417")
backdrop.Parent = gui

local panel = Instance.new("ScrollingFrame")
panel.AnchorPoint = Vector2.new(0.5, 0.5)
panel.Position = UDim2.fromScale(0.5, 0.5)
panel.Size = UDim2.fromScale(0.9, 0.92)
panel.AutomaticCanvasSize = Enum.AutomaticSize.Y
panel.CanvasSize = UDim2.new()
panel.ScrollingDirection = Enum.ScrollingDirection.Y
panel.ScrollBarThickness = 4
panel.BackgroundColor3 = Color3.fromHex("#1b1d22")
panel.ScrollBarImageColor3 = muted
panel.BorderSizePixel = 0
panel.Parent = backdrop
local limit = Instance.new("UISizeConstraint")
limit.MaxSize = Vector2.new(540, 430)
limit.Parent = panel

local function rounded(node, radius)
    local corner = Instance.new("UICorner")
    corner.CornerRadius = UDim.new(0, radius)
    corner.Parent = node
end
local function outline(node)
    local stroke = Instance.new("UIStroke")
    stroke.ApplyStrokeMode = Enum.ApplyStrokeMode.Border
    stroke.Color = line
    stroke.Parent = node
    return stroke
end
rounded(panel, 14)
outline(panel)
local layout = Instance.new("UIListLayout")
layout.Padding = UDim.new(0, 8)
layout.SortOrder = Enum.SortOrder.LayoutOrder
layout.Parent = panel
local padding = Instance.new("UIPadding")
padding.PaddingLeft = UDim.new(0, 18)
padding.PaddingRight = UDim.new(0, 18)
padding.PaddingTop = UDim.new(0, 18)
padding.PaddingBottom = UDim.new(0, 18)
padding.Parent = panel

local function textRow(order, text, size, color)
    local label = Instance.new("TextLabel")
    label.LayoutOrder = order
    label.Size = UDim2.new(1, 0, 0, 0)
    label.AutomaticSize = Enum.AutomaticSize.Y
    label.BackgroundTransparency = 1
    label.Font = Enum.Font.GothamMedium
    label.TextWrapped = true
    label.TextXAlignment = Enum.TextXAlignment.Left
    label.TextColor3 = color or textColor
    label.TextSize = size
    label.Text = text
    label.Parent = panel
    return label
end

local stripe = Instance.new("Frame")
stripe.Size = UDim2.new(1, 0, 0, 5)
stripe.BorderSizePixel = 0
stripe.BackgroundColor3 = accent
stripe.Parent = panel
textRow(1, config:WaitForChild("ProjectName").Value, 26)
textRow(2, config:WaitForChild("Theme").Value, 15, muted)
local stats = textRow(3, "正在读取设备状态…", 19)
textRow(4, "重置场景 · 初始金币", 15, muted)

local seeds = Instance.new("Frame")
seeds.LayoutOrder = 5
seeds.Size = UDim2.new(1, 0, 0, 46)
seeds.BackgroundTransparency = 1
seeds.Parent = panel
local row = Instance.new("UIListLayout")
row.FillDirection = Enum.FillDirection.Horizontal
row.Padding = UDim.new(0, 6)
row.Parent = seeds

local buttons = {}
local function button(parent, text, size)
    local item = Instance.new("TextButton")
    item.Size = size
    item.Font = Enum.Font.GothamMedium
    item.TextSize = 18
    item.TextWrapped = true
    item.TextColor3 = textColor
    item.BackgroundColor3 = control
    item.Text = text
    item.Parent = parent
    rounded(item, 8)
    outline(item)
    return item
end
for _, amount in {80, 100, 120} do
    buttons[amount] = button(seeds, tostring(amount), UDim2.new(1/3, -4, 1, 0))
    buttons[amount].LayoutOrder = amount
end
row.SortOrder = Enum.SortOrder.LayoutOrder
local upgrade = button(panel, "升级设备", UDim2.new(1, 0, 0, 48))
upgrade.LayoutOrder = 6
local feedback = textRow(7, "", 17)
textRow(8, "构建 " .. config:WaitForChild("Version").Value, 13, muted)

local busy = false
local function perform(action, amount)
    if busy then return end
    busy = true
    local ok, result = pcall(function()
        return request:InvokeServer(action, amount)
    end)
    busy = false
    if not ok then
        feedback.Text = "连接中断，请再次操作。"
        return
    end
    stats.Text = string.format("余额 %d 金币   等级 %d   产速 %d / 秒", result.balance, result.level, result.rate)
    upgrade.Text = if result.level == 2 then "升级已完成" else "升级设备 · " .. config.Price.Value .. " 金币"
    upgrade.BackgroundColor3 = if result.eligible then accent else control
    upgrade.TextColor3 = if result.eligible then onAccent else muted
    upgrade.AutoButtonColor = result.eligible
    feedback.Text = result.feedback
    for seed, item in buttons do
        item.BackgroundColor3 = if seed == result.seed then selected else control
        item.UIStroke.Color = if seed == result.seed then selectedBorder else line
    end
end

for amount, item in buttons do
    item.Activated:Connect(function()
        perform("reset", amount)
    end)
end
upgrade.Activated:Connect(function()
    perform("upgrade")
end)
input.InputBegan:Connect(function(key, processed)
    if not processed and key.KeyCode == Enum.KeyCode.U then
        perform("upgrade")
    end
end)
perform("inspect")
